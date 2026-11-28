"""Evidence checks for an oversized class with outside-module dependents."""

from typing import TYPE_CHECKING

from driftguard import schema
from driftguard.analyse.config import OVERSIZED_MIN_PERCENTILE
from driftguard.analyse.evidence import (
    ReadBlob,
    publish,
    span_keys,
    validate_basics,
    validate_spans,
)
from driftguard.analyse.ranking import percentile_ranks

if TYPE_CHECKING:
    from driftguard.model.types import Edge, ModelGraph, Node
    from driftguard.pipeline import AnalysisContext
    from driftguard.schema import Finding


def _module_of(node: Node, by_id: dict[str, Node]) -> str:
    seen: set[str] = set()
    while node.level != "module":
        if node.id in seen or node.parent is None or node.parent not in by_id:
            raise ValueError(f"component {node.id} has no module ancestor")
        seen.add(node.id)
        node = by_id[node.parent]
    return node.id


def validate_oversized_finding(
    finding: Finding,
    graph: ModelGraph,
    report_sha: str,
    read_blob: ReadBlob,
) -> Finding:
    """Verify current size and cited incoming references from other modules."""
    validate_basics(finding, graph, report_sha)
    if finding.type != "oversized_component" or finding.level != "class":
        raise ValueError("expected a class-level oversized-component finding")
    if finding.label != "structural_observation" or finding.dimension != "structure":
        raise ValueError("oversized component has the wrong evidence classification")
    if finding.tactics != ("split_module",):
        raise ValueError("oversized component needs the split-module tactic")
    if len(finding.nodes) != 1 or finding.id != f"oversized:{finding.nodes[0]}":
        raise ValueError("oversized component needs one stable class node ID")
    by_id = {node.id: node for node in graph.nodes}
    target = by_id.get(finding.nodes[0])
    if target is None or target.level != "class":
        raise ValueError("oversized target class is absent from the graph")
    target_module = _module_of(target, by_id)
    incoming = [
        edge
        for edge in graph.edges
        if edge.level == "class"
        and edge.dst == target.id
        and edge.src in by_id
        and _module_of(by_id[edge.src], by_id) != target_module
    ]
    if not incoming:
        raise ValueError("oversized component has no outside-module incoming reference")
    facts = {fact.name: fact.value for fact in finding.facts}
    if facts.get("loc") != target.metrics.loc:
        raise ValueError("oversized size fact disagrees with graph metrics")
    if facts.get("incoming_references") != sum(edge.weight for edge in incoming):
        raise ValueError("oversized incoming-reference fact disagrees with the graph")
    cited = set(span_keys(finding.evidence))
    supported = {(ev.file, ev.span.start, ev.span.end) for edge in incoming for ev in edge.evidence}
    if not cited <= supported:
        raise ValueError("oversized evidence does not back an outside-module incoming edge")
    validate_spans(finding.evidence, report_sha, read_blob)
    return finding


class OversizedComponentDetector:
    """Find classes that are both large and depended on from other modules."""

    def detect(self, context: AnalysisContext) -> tuple[schema.Finding, ...]:
        graph = context.graph
        classes = {n.id: n for n in graph.nodes if n.level == "class"}
        by_id = {n.id: n for n in graph.nodes}
        modules = {m.id: m for m in context.modules.modules}
        incoming: dict[str, list[Edge]] = {key: [] for key in classes}
        for edge in graph.edges:
            if edge.level != "class" or edge.src not in classes or edge.dst not in classes:
                continue
            if _module_of(classes[edge.src], by_id) != _module_of(classes[edge.dst], by_id):
                incoming[edge.dst].append(edge)
        size_pct = percentile_ranks({key: float(n.metrics.loc) for key, n in classes.items()})
        exposure = {
            key: float(sum(edge.weight for edge in entries)) for key, entries in incoming.items()
        }
        exposure_pct = percentile_ranks(exposure)
        churn = {item.path: item.lines_added + item.lines_deleted for item in context.history.churn}
        activity_pct = percentile_ranks(
            {key: float(churn.get(n.path, 0)) for key, n in classes.items()}
        )
        refs_by_id = {ref.id: ref for ref in context.refs}
        findings: list[schema.Finding] = []
        for key, node in sorted(classes.items()):
            if (
                size_pct[key] < OVERSIZED_MIN_PERCENTILE
                or exposure_pct[key] < OVERSIZED_MIN_PERCENTILE
            ):
                continue
            witnesses = [ev for edge in incoming[key] for ev in edge.evidence]
            if not witnesses:
                continue
            witness = min(witnesses, key=lambda ev: (ev.file, ev.span.start, ev.span.end))
            evidence = (
                schema.Evidence(
                    file=witness.file, start_line=witness.span.start, end_line=witness.span.end
                ),
            )
            ref_ids = tuple(
                sorted(
                    {
                        ref.id
                        for edge in incoming[key]
                        for ref_id in edge.reference_ids
                        if (ref := refs_by_id.get(ref_id)) is not None
                        and ref.file == witness.file
                        and ref.line == witness.span.start
                    }
                )
            )
            module = _module_of(node, by_id)
            finding = schema.Finding(
                id=f"oversized:{key}",
                type="oversized_component",
                label="structural_observation",
                dimension="structure",
                level="class",
                title=(
                    f"{node.name} has {node.metrics.loc:,} lines and "
                    f"{int(exposure[key]):,} references from other modules"
                ),
                group=modules[module].group,
                nodes=(key,),
                evidence=evidence,
                reference_ids=ref_ids,
                facts=(
                    schema.Fact(
                        name="file_churn",
                        value=churn.get(node.path, 0),
                        unit="lines changed",
                        percentile=activity_pct[key],
                    ),
                    schema.Fact(
                        name="incoming_references",
                        value=exposure[key],
                        unit="references",
                        percentile=exposure_pct[key],
                    ),
                    schema.Fact(
                        name="loc", value=node.metrics.loc, unit="lines", percentile=size_pct[key]
                    ),
                ),
                tactics=("split_module",),
                activity_percentile=activity_pct[key],
                exposure_percentile=exposure_pct[key],
                first_inspection=(
                    f"Inspect the outside-module reference at {witness.file}:"
                    f"{witness.span.start} and the responsibilities of {node.name}."
                ),
            )
            published = publish(
                validate_oversized_finding, finding, graph, graph.snapshot.sha, context.read_blob
            )
            if published is not None:
                findings.append(published)
        return tuple(sorted(findings, key=lambda f: f.id))

"""Evidence checks for an oversized class with outside-module dependents."""

from typing import TYPE_CHECKING

from driftguard.analyse.evidence import ReadBlob, span_keys, validate_basics, validate_spans

if TYPE_CHECKING:
    from driftguard.model.types import ModelGraph, Node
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

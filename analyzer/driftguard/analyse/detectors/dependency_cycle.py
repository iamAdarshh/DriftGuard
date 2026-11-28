"""Provenance checks for a module dependency-cycle finding.

The SCC detector will supply an ordered example loop. This check runs at the
small Finding output boundary, before the finding is published.
"""

from collections import deque
from itertools import pairwise
from typing import TYPE_CHECKING

import rustworkx as rx

from driftguard import schema
from driftguard.analyse.evidence import (
    ReadBlob,
    publish,
    span_keys,
    validate_basics,
    validate_spans,
)
from driftguard.analyse.ranking import percentile_of
from driftguard.model.graph import class_types

if TYPE_CHECKING:
    from collections.abc import Sequence

    from driftguard.model.types import Edge, ModelGraph
    from driftguard.pipeline import AnalysisContext
    from driftguard.schema import Finding


def validate_cycle_finding(
    finding: Finding,
    graph: ModelGraph,
    cycle: Sequence[str],
    report_sha: str,
    read_blob: ReadBlob,
) -> Finding:
    """Return a cycle finding only when its ordered loop has source witnesses.

    ``read_blob`` must read from the given commit, returning None for a missing
    path. The caller should omit a finding when this function raises ValueError.
    """
    validate_basics(finding, graph, report_sha)
    if finding.type != "dependency_cycle" or finding.level != "module":
        raise ValueError("expected a module dependency-cycle finding")
    if finding.label != "structural_observation" or finding.dimension != "structure":
        raise ValueError("cycle finding has the wrong evidence classification")
    if "restrict_dependencies" not in finding.tactics:
        raise ValueError("cycle finding needs the restrict-dependencies tactic")
    if len(cycle) < 3 or cycle[0] != cycle[-1] or len(set(cycle[:-1])) < 2:
        raise ValueError("cycle must be a closed loop through at least two modules")
    if len(set(cycle[:-1])) != len(cycle) - 1:
        raise ValueError("cycle example must not repeat an interior module")

    nodes = set(cycle[:-1])
    graph_modules = {node.id for node in graph.nodes if node.level == "module"}
    if nodes - graph_modules:
        raise ValueError("cycle names a module absent from the graph")
    if not nodes <= set(finding.nodes) or finding.nodes != tuple(sorted(set(finding.nodes))):
        raise ValueError("cycle finding nodes must be sorted and contain the example loop")
    if set(finding.nodes) - graph_modules:
        raise ValueError("cycle finding names a module absent from the graph")
    if finding.id != "cycle:" + "+".join(finding.nodes):
        raise ValueError("cycle finding ID must be stable for its module set")
    cited = span_keys(finding.evidence)

    edges = {(edge.src, edge.dst): edge for edge in graph.edges if edge.level == "module"}
    supported: set[tuple[str, int, int]] = set()
    for src, dst in pairwise(cycle):
        edge = edges.get((src, dst))
        if edge is None:
            raise ValueError(f"cycle hop {src} -> {dst} has no module edge")
        witnesses = {
            (ev.file, ev.span.start, ev.span.end)
            for ev in edge.evidence
            if (ev.file, ev.span.start, ev.span.end) in cited
        }
        if not witnesses:
            raise ValueError(f"cycle hop {src} -> {dst} has no cited source witness")
        supported.update(witnesses)
    if supported != set(cited):
        raise ValueError("cycle finding cites evidence outside its example loop")

    validate_spans(finding.evidence, report_sha, read_blob)
    return finding


class DependencyCycleDetector:
    """One evidenced finding per nontrivial module SCC."""

    def detect(self, context: AnalysisContext) -> tuple[schema.Finding, ...]:
        graph = context.graph
        module_ids = tuple(n.id for n in graph.nodes if n.level == "module")
        edges = {
            (e.src, e.dst): e
            for e in graph.edges
            if e.level == "module" and e.src != e.dst and e.evidence
        }
        native = rx.PyDiGraph()
        native.add_nodes_from(module_ids)
        index = {module: i for i, module in enumerate(module_ids)}
        for src, dst in sorted(edges):
            native.add_edge(index[src], index[dst], None)
        components = tuple(
            sorted(
                tuple(sorted(module_ids[i] for i in members))
                for members in rx.strongly_connected_components(native)
            )
        )
        component_of = {
            module: "+".join(component) for component in components for module in component
        }
        outside_sources: dict[str, set[str]] = {"+".join(c): set() for c in components}
        internal_edges: dict[str, dict[tuple[str, str], Edge]] = {
            "+".join(c): {} for c in components
        }
        for (src, dst), edge in edges.items():
            src_component = component_of[src]
            dst_component = component_of[dst]
            if src_component == dst_component:
                internal_edges[src_component][src, dst] = edge
            else:
                outside_sources[dst_component].add(src)
        churn = {item.path: item.commits for item in context.history.churn}
        modules = {m.id: m for m in context.modules.modules}
        commits_by_path: dict[str, set[str]] = {}
        for commit in context.history.commits:
            if not commit.is_bot:
                for path in commit.files:
                    commits_by_path.setdefault(path, set()).add(commit.sha)
        # Peers on the same scale (PLAN 5): a loop's witness-file commits against
        # every analysed file's qualifying commits, and the outside modules that
        # depend on the loop against each module's dependent-module count.
        file_activity = [float(churn.get(f.path, 0)) for f in context.files]
        dependents: dict[str, set[str]] = {m: set() for m in module_ids}
        for src, dst in edges:
            dependents[dst].add(src)
        module_exposure = [float(len(dependents[m])) for m in module_ids]
        activity: dict[str, float] = {}
        exposure: dict[str, float] = {}
        activity_pct: dict[str, float] = {}
        exposure_pct: dict[str, float] = {}
        loops: dict[str, tuple[tuple[str, ...], tuple[tuple[Edge, schema.Evidence], ...]]] = {}
        for component in components:
            if len(component) == 1:
                continue
            key = "+".join(component)
            example = _example_loop(component, internal_edges[key], churn)
            if example is None:
                continue
            _, witnesses = example
            loops[key] = example
            activity[key] = float(
                len(set[str]().union(*(commits_by_path.get(ev.file, set()) for _, ev in witnesses)))
            )
            exposure[key] = float(len(outside_sources[key]))
            activity_pct[key] = percentile_of(activity[key], file_activity)
            exposure_pct[key] = percentile_of(exposure[key], module_exposure)
        refs_by_id = {ref.id: ref for ref in context.refs}
        kinds = {node_id: f.types[i].kind for node_id, f, i in class_types(context.files) if i >= 0}
        findings: list[schema.Finding] = []
        for component in components:
            key = "+".join(component)
            if key not in loops:
                continue
            loop, witnesses = loops[key]
            cited = tuple(sorted({(ev.file, ev.start_line, ev.end_line) for _, ev in witnesses}))
            evidence = tuple(schema.Evidence(file=p, start_line=a, end_line=b) for p, a, b in cited)
            reference_ids = tuple(
                sorted(
                    {
                        ref_id
                        for edge, ev in witnesses
                        for ref_id in edge.reference_ids
                        if (ref := refs_by_id.get(ref_id)) is not None
                        and ref.file == ev.file
                        and ref.line == ev.start_line
                    }
                )
            )
            type_only_hops = sum(
                edge.type_only
                or any(
                    ref.type_only
                    for ref_id in edge.reference_ids
                    if (ref := refs_by_id.get(ref_id)) is not None
                    and ref.file == ev.file
                    and ref.line == ev.start_line
                )
                for edge, ev in witnesses
            )
            files = {ev.file for _, ev in witnesses}
            commits = tuple(
                sorted({sha for path in files for sha in commits_by_path.get(path, set())})
            )
            first_edge, first = witnesses[0]
            targets = {
                ref.target
                for ref_id in first_edge.reference_ids
                if (ref := refs_by_id.get(ref_id)) is not None
                and ref.file == first.file
                and ref.line == first.start_line
            }
            # PLAN 4.3: dependency inversion only when the witness points at one
            # concrete class (an interface is already the abstraction).
            concrete = len(targets) == 1 and kinds.get(next(iter(targets)) or "") == "class"
            title = f"Dependency cycle between {len(component)} modules"
            if type_only_hops:
                title += f" ({type_only_hops} type-only hops)"
            finding = schema.Finding(
                id=f"cycle:{key}",
                type="dependency_cycle",
                label="structural_observation",
                dimension="structure",
                level="module",
                title=title,
                group=min(modules[mid].group for mid in component),
                nodes=component,
                evidence=evidence,
                reference_ids=reference_ids,
                commits=commits,
                facts=(
                    schema.Fact(name="module_count", value=len(component), unit="modules"),
                    schema.Fact(
                        name="outside_modules",
                        value=exposure[key],
                        unit="modules",
                        percentile=exposure_pct[key],
                    ),
                    schema.Fact(
                        name="type_only_hops",
                        value=type_only_hops,
                        unit="module edges",
                    ),
                    schema.Fact(
                        name="witness_file_commits",
                        value=activity[key],
                        unit="commits",
                        percentile=activity_pct[key],
                    ),
                ),
                tactics=(
                    ("restrict_dependencies", "abstract_common_services")
                    if concrete
                    else ("restrict_dependencies",)
                ),
                activity_percentile=activity_pct[key],
                exposure_percentile=exposure_pct[key],
                first_inspection=(
                    f"Inspect the {loop[0]} to {loop[1]} reference "
                    f"at {first.file}:{first.start_line}."
                ),
            )
            published = publish(
                validate_cycle_finding, finding, graph, loop, graph.snapshot.sha, context.read_blob
            )
            if published is not None:
                findings.append(published)
        return tuple(sorted(findings, key=lambda f: f.id))


def _example_loop(
    component: tuple[str, ...], edges: dict[tuple[str, str], Edge], churn: dict[str, int]
) -> tuple[tuple[str, ...], tuple[tuple[Edge, schema.Evidence], ...]] | None:
    members = set(component)
    choices: list[tuple[int, str, str, str, int, int, Edge, schema.Evidence]] = []
    for (src, dst), edge in edges.items():
        if src in members and dst in members:
            for ev in edge.evidence:
                choices.append(
                    (
                        -churn.get(ev.file, 0),
                        src,
                        dst,
                        ev.file,
                        ev.span.start,
                        ev.span.end,
                        edge,
                        schema.Evidence(
                            file=ev.file, start_line=ev.span.start, end_line=ev.span.end
                        ),
                    )
                )
    if not choices:
        return None
    _, src, dst, _, _, _, first_edge, first_witness = min(choices, key=lambda item: item[:6])
    adjacency: dict[str, list[str]] = {node: [] for node in component}
    for source, target in edges:
        adjacency[source].append(target)
    for targets in adjacency.values():
        targets.sort()
    queue: deque[str] = deque([dst])
    previous: dict[str, str | None] = {dst: None}
    while queue:
        current = queue.popleft()
        for nxt in adjacency[current]:
            if nxt == src:
                previous[src] = current
                queue.clear()
                break
            if nxt not in previous:
                previous[nxt] = current
                queue.append(nxt)
    if src not in previous:
        return None
    reverse_path = [src]
    while reverse_path[-1] != dst:
        parent = previous[reverse_path[-1]]
        assert parent is not None
        reverse_path.append(parent)
    return_path = tuple(reversed(reverse_path))
    loop = (src, *return_path)
    witnesses: list[tuple[Edge, schema.Evidence]] = [(first_edge, first_witness)]
    for a, b in pairwise(return_path):
        edge = edges[a, b]
        ev = min(
            edge.evidence,
            key=lambda item: (-churn.get(item.file, 0), item.file, item.span.start, item.span.end),
        )
        witnesses.append(
            (edge, schema.Evidence(file=ev.file, start_line=ev.span.start, end_line=ev.span.end))
        )
    return loop, tuple(witnesses)

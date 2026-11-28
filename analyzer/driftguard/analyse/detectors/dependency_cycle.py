"""Provenance checks for a module dependency-cycle finding.

The SCC detector will supply an ordered example loop. This check runs at the
small Finding output boundary, before the finding is published.
"""

from itertools import pairwise
from typing import TYPE_CHECKING

from driftguard.analyse.evidence import ReadBlob, span_keys, validate_basics, validate_spans

if TYPE_CHECKING:
    from collections.abc import Sequence

    from driftguard.model.types import ModelGraph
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
    if finding.nodes != tuple(sorted(nodes)):
        raise ValueError("cycle finding nodes must be sorted and match the loop")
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

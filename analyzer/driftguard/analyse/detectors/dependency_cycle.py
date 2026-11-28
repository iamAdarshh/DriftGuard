"""Provenance checks for a module dependency-cycle finding.

The SCC detector will supply an ordered example loop. This check runs at the
small Finding output boundary, before the finding is published.
"""

from collections.abc import Callable, Sequence
from itertools import pairwise
from pathlib import PurePosixPath
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from driftguard.model.types import ModelGraph
    from driftguard.schema import Finding

type ReadBlob = Callable[[str, str], bytes | None]  # (snapshot SHA, repo-relative path)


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
    if graph.snapshot.sha != report_sha:
        raise ValueError("cycle finding snapshot SHA differs from report SHA")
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
    if not finding.first_inspection.strip():
        raise ValueError("cycle finding needs a concrete first inspection")
    if not finding.facts:
        raise ValueError("cycle finding needs raw facts")
    if tuple(f.name for f in finding.facts) != tuple(sorted({f.name for f in finding.facts})):
        raise ValueError("cycle facts must be sorted and unique")

    cited = tuple((ev.file, ev.start_line, ev.end_line) for ev in finding.evidence)
    if cited != tuple(sorted(set(cited))):
        raise ValueError("cycle evidence must be sorted and unique")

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

    line_counts: dict[str, int] = {}
    for path, _, end_line in cited:
        posix_path = PurePosixPath(path)
        if not path or posix_path.is_absolute() or ".." in posix_path.parts:
            raise ValueError(f"invalid source path: {path}")
        if path not in line_counts:
            blob = read_blob(report_sha, path)
            if blob is None:
                raise ValueError(f"source path missing at snapshot: {path}")
            line_counts[path] = len(blob.splitlines())
        if end_line > line_counts[path]:
            raise ValueError(f"source span exceeds snapshot blob: {path}:{end_line}")
    return finding

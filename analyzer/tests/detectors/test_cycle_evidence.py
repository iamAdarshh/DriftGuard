"""A two-module loop: app imports db, and db imports app."""

from typing import TYPE_CHECKING

import pytest

from driftguard.analyse.detectors.dependency_cycle import validate_cycle_finding
from driftguard.model.types import (
    Edge,
    ModelGraph,
    Node,
    NodeMetrics,
    Snapshot,
    Span,
)
from driftguard.model.types import Evidence as GraphEvidence
from driftguard.schema import Evidence, Fact, Finding

if TYPE_CHECKING:
    from collections.abc import Callable, Mapping

SHA = "a" * 40
APP = "module:app"
DB = "module:db"
SOURCES: dict[str, bytes] = {
    "app/main.ts": b"import { save } from '../db/store';\nrun();\n",
    "db/store.ts": b"import { config } from '../app/main';\nsave();\n",
}


def _module(name: str) -> Node:
    return Node(
        id=f"module:{name}",
        level="module",
        parent=None,
        name=name,
        path=name,
        language="typescript",
        role="other",
        metrics=NodeMetrics(loc=2, types=0, methods=0, complexity_sum=0, complexity_max=0),
    )


def _edge(src: str, dst: str, file: str, *, witnessed: bool = True) -> Edge:
    evidence = (GraphEvidence(file=file, span=Span(start=1, end=1)),) if witnessed else ()
    return Edge(src=src, dst=dst, level="module", weight=1, kinds=("import",), evidence=evidence)


def _graph(*, return_witnessed: bool = True) -> ModelGraph:
    return ModelGraph(
        snapshot=Snapshot(name="head", sha=SHA, committed_at="2026-11-28T10:00:00Z"),
        nodes=(_module("app"), _module("db")),
        edges=(
            _edge(APP, DB, "app/main.ts"),
            _edge(DB, APP, "db/store.ts", witnessed=return_witnessed),
        ),
    )


def _finding() -> Finding:
    return Finding(
        id=f"cycle:{APP}+{DB}",
        type="dependency_cycle",
        label="structural_observation",
        dimension="structure",
        level="module",
        title="app and db depend on each other",
        group="core",
        nodes=(APP, DB),
        evidence=(
            Evidence(file="app/main.ts", start_line=1, end_line=1),
            Evidence(file="db/store.ts", start_line=1, end_line=1),
        ),
        facts=(Fact(name="module_count", value=2, unit="modules"),),
        tactics=("restrict_dependencies",),
        first_inspection="Inspect the app -> db import at app/main.ts:1.",
    )


def _read_blob(sources: Mapping[str, bytes]) -> Callable[[str, str], bytes | None]:
    def read_blob(sha: str, path: str) -> bytes | None:
        assert sha == SHA
        return sources.get(path)

    return read_blob


def test_two_module_cycle_has_a_source_witness_for_each_arrow() -> None:
    finding = _finding()
    assert (
        validate_cycle_finding(finding, _graph(), (APP, DB, APP), SHA, _read_blob(SOURCES))
        is finding
    )


def test_missing_return_arrow_witness_rejects_cycle() -> None:
    with pytest.raises(ValueError, match="has no cited source witness"):
        validate_cycle_finding(
            _finding(), _graph(return_witnessed=False), (APP, DB, APP), SHA, _read_blob(SOURCES)
        )


def test_module_absent_from_graph_rejects_cycle() -> None:
    missing = "module:worker"
    finding = _finding().model_copy(update={"nodes": (APP, missing)})
    with pytest.raises(ValueError, match="absent from the graph"):
        validate_cycle_finding(finding, _graph(), (APP, missing, APP), SHA, _read_blob(SOURCES))


def test_unsorted_evidence_rejects_cycle() -> None:
    finding = _finding()
    finding = finding.model_copy(update={"evidence": tuple(reversed(finding.evidence))})
    with pytest.raises(ValueError, match="sorted and unique"):
        validate_cycle_finding(finding, _graph(), (APP, DB, APP), SHA, _read_blob(SOURCES))


def test_cycle_needs_a_raw_fact() -> None:
    finding = _finding().model_copy(update={"facts": ()})
    with pytest.raises(ValueError, match="needs raw facts"):
        validate_cycle_finding(finding, _graph(), (APP, DB, APP), SHA, _read_blob(SOURCES))


def test_report_sha_must_match_graph_snapshot() -> None:
    with pytest.raises(ValueError, match="snapshot SHA differs"):
        validate_cycle_finding(_finding(), _graph(), (APP, DB, APP), "b" * 40, _read_blob(SOURCES))


def test_source_must_exist_in_pinned_snapshot() -> None:
    with pytest.raises(ValueError, match="source path missing"):
        validate_cycle_finding(
            _finding(),
            _graph(),
            (APP, DB, APP),
            SHA,
            _read_blob({"app/main.ts": SOURCES["app/main.ts"]}),
        )


def test_span_must_fit_pinned_source() -> None:
    finding = _finding()
    bad_evidence = Evidence(file="db/store.ts", start_line=3, end_line=3)
    finding = finding.model_copy(update={"evidence": (finding.evidence[0], bad_evidence)})
    graph = _graph()
    bad_edge = _edge(DB, APP, "db/store.ts")
    bad_edge = Edge(
        src=bad_edge.src,
        dst=bad_edge.dst,
        level=bad_edge.level,
        weight=bad_edge.weight,
        kinds=bad_edge.kinds,
        evidence=(GraphEvidence(file="db/store.ts", span=Span(start=3, end=3)),),
    )
    graph = ModelGraph(snapshot=graph.snapshot, nodes=graph.nodes, edges=(graph.edges[0], bad_edge))
    with pytest.raises(ValueError, match="source span exceeds"):
        validate_cycle_finding(finding, graph, (APP, DB, APP), SHA, _read_blob(SOURCES))

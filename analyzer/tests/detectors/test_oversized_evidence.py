"""A large core class is imported by a class in another module."""

import pytest

from driftguard.analyse.detectors.oversized_component import validate_oversized_finding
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

SHA = "a" * 40
TARGET = "class:core/Engine.ts"
CLIENT = "class:ui/Screen.ts"
IMPORT_FILE = "ui/Screen.ts"
SOURCES = {IMPORT_FILE: b"import { Engine } from '../core/Engine';\n"}


def _node(id: str, level: str, parent: str | None, path: str, loc: int) -> Node:
    return Node(
        id=id,
        level=level,  # pyright: ignore[reportArgumentType] -- test graph levels are fixed literals
        parent=parent,
        name=id,
        path=path,
        language="typescript",
        role="other",
        metrics=NodeMetrics(loc=loc, types=1, methods=1, complexity_sum=1, complexity_max=1),
    )


def _graph(*, outside: bool = True, witnessed: bool = True) -> ModelGraph:
    client_module = "module:ui" if outside else "module:core"
    nodes = (
        _node(TARGET, "class", "module:core", "core/Engine.ts", 300),
        _node(CLIENT, "class", client_module, IMPORT_FILE, 10),
        _node("module:core", "module", None, "core", 300),
        _node("module:ui", "module", None, "ui", 10),
    )
    evidence = (GraphEvidence(file=IMPORT_FILE, span=Span(start=1, end=1)),) if witnessed else ()
    edge = Edge(
        src=CLIENT, dst=TARGET, level="class", weight=2, kinds=("import",), evidence=evidence
    )
    return ModelGraph(
        snapshot=Snapshot(name="head", sha=SHA, committed_at="2026-11-28T10:00:00Z"),
        nodes=nodes,
        edges=(edge,),
    )


def _finding() -> Finding:
    return Finding(
        id=f"oversized:{TARGET}",
        type="oversized_component",
        label="structural_observation",
        dimension="structure",
        level="class",
        title="Engine is large and used outside core",
        group="core",
        nodes=(TARGET,),
        evidence=(Evidence(file=IMPORT_FILE, start_line=1, end_line=1),),
        facts=(
            Fact(name="incoming_references", value=2, unit="references"),
            Fact(name="loc", value=300, unit="lines"),
        ),
        tactics=("split_module",),
        first_inspection="Inspect the Engine import in ui/Screen.ts:1.",
    )


def _reader(sha: str, path: str) -> bytes | None:
    return SOURCES.get(path) if sha == SHA else None


def test_large_class_with_outside_import_has_a_concrete_witness() -> None:
    finding = _finding()
    assert validate_oversized_finding(finding, _graph(), SHA, _reader) is finding


def test_import_from_same_module_does_not_prove_outside_exposure() -> None:
    with pytest.raises(ValueError, match="no outside-module incoming"):
        validate_oversized_finding(_finding(), _graph(outside=False), SHA, _reader)


def test_incoming_edge_without_source_witness_is_rejected() -> None:
    with pytest.raises(ValueError, match="does not back"):
        validate_oversized_finding(_finding(), _graph(witnessed=False), SHA, _reader)


def test_size_fact_must_match_current_graph_metrics() -> None:
    finding = _finding()
    bad_facts = (
        finding.facts[0],
        Fact(name="loc", value=999, unit="lines"),
    )
    finding = finding.model_copy(update={"facts": bad_facts})
    with pytest.raises(ValueError, match="size fact disagrees"):
        validate_oversized_finding(finding, _graph(), SHA, _reader)


def test_import_source_must_exist_at_snapshot() -> None:
    with pytest.raises(ValueError, match="source path missing"):
        validate_oversized_finding(_finding(), _graph(), SHA, lambda _sha, _path: None)

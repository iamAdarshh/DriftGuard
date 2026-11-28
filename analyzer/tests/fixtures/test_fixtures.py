"""Check source evidence in the dependency and documented-rule fixtures."""

from collections import Counter
from pathlib import Path
from typing import TYPE_CHECKING

import msgspec
import pytest

from driftguard.model.modules import module_id
from driftguard.pipeline import analyze_directory

if TYPE_CHECKING:
    from driftguard.pipeline import AnalysisContext
    from driftguard.schema import Finding

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"


class ExpectedReference(msgspec.Struct, frozen=True):
    kind: str
    line: int
    text: str


class ExpectedModuleEdge(msgspec.Struct, frozen=True):
    source_module: str
    target_module: str
    source_class: str
    target_class: str
    file: str
    references: tuple[ExpectedReference, ...]


class ExpectedGraph(msgspec.Struct, frozen=True):
    module_edges: tuple[ExpectedModuleEdge, ...]


class ExpectedRuleDocument(msgspec.Struct, frozen=True):
    file: str
    line: int


class ExpectedRuleService(msgspec.Struct, frozen=True):
    file: str
    line: int
    kind: str
    target_text: str
    target_file: str
    text: str
    expected_violations: int
    usage: str | None = None


class ExpectedProjectRule(msgspec.Struct, frozen=True):
    rule_id: str
    document: ExpectedRuleDocument
    services: tuple[ExpectedRuleService, ...]


def _check_parse_errors(context: AnalysisContext) -> tuple[tuple[Finding, ...], tuple[str, ...]]:
    assert all(file.parse_errors == 0 for file in context.files)
    return (), ()


@pytest.mark.parametrize(("name", "edge_count"), [("clean-chain", 2), ("dependency-cycle", 3)])
def test_fixture_module_edges_and_references(name: str, edge_count: int) -> None:
    fixture = FIXTURES / name
    expected = msgspec.json.decode((fixture / "expected.json").read_bytes(), type=ExpectedGraph)
    run = analyze_directory(fixture, f"fixture-{name}", workers=1, analyse=_check_parse_errors)

    assert {node.id for node in run.analysis.nodes if node.level == "module"} == {
        "module:catalog",
        "module:checkout",
        "module:pricing",
    }
    module_edges = [edge for edge in run.analysis.edges if edge.level == "module"]
    expected_edges = {
        (module_id(edge.source_module), module_id(edge.target_module)): edge
        for edge in expected.module_edges
    }
    assert len(module_edges) == len(expected.module_edges) == edge_count
    assert {(edge.src, edge.dst) for edge in module_edges} == expected_edges.keys()

    references_by_id = {reference.id: reference for reference in run.references.references}
    linked_ids: list[str] = []
    for actual_edge in module_edges:
        edge = expected_edges[actual_edge.src, actual_edge.dst]
        reference_ids = run.references.edge_references[actual_edge.id]
        assert actual_edge.references == len(reference_ids) == len(edge.references) == 2
        linked_ids.extend(reference_ids)

        actual_references = sorted(
            (references_by_id[reference_id] for reference_id in reference_ids),
            key=lambda ref: ref.evidence.start_line,
        )
        lines = (fixture / edge.file).read_text(encoding="utf-8").splitlines()
        for actual, witness in zip(actual_references, edge.references, strict=True):
            assert actual.status == "resolved"
            assert (actual.source, actual.target) == (edge.source_class, edge.target_class)
            assert actual.kind == witness.kind
            assert actual.evidence.file == edge.file
            assert actual.evidence.start_line == actual.evidence.end_line == witness.line
            assert lines[witness.line - 1].strip() == witness.text

    assert Counter(linked_ids) == Counter(
        ref.id for ref in run.references.references if ref.status == "resolved"
    )


@pytest.mark.parametrize(
    ("name", "rule_id"),
    [
        ("artemis-entity-manager", "no-direct-entity-manager"),
        ("n8n-typeorm-boundary", "typeorm-persistence-boundary"),
    ],
)
def test_documented_rule_fixture_references(name: str, rule_id: str) -> None:
    fixture = FIXTURES / name
    expected = msgspec.json.decode(
        (fixture / "expected.json").read_bytes(), type=ExpectedProjectRule
    )
    assert expected.rule_id == rule_id
    assert sorted(service.expected_violations for service in expected.services) == [0, 1]
    document = (fixture / expected.document.file).read_text(encoding="utf-8").splitlines()
    assert 1 <= expected.document.line <= len(document)
    assert document[expected.document.line - 1].strip()

    run = analyze_directory(fixture, f"fixture-{name}", workers=1, analyse=_check_parse_errors)
    nodes = {node.id: node for node in run.analysis.nodes}
    service_ids = {
        node.path: node.id
        for node in run.analysis.nodes
        if node.level == "class" and node.role == "service"
    }
    assert service_ids.keys() == {service.file for service in expected.services}

    for service in expected.services:
        references = [
            ref
            for ref in run.references.references
            if ref.source == service_ids[service.file]
            and ref.kind == service.kind
            and ref.usage == service.usage
        ]
        assert len(references) == 1
        reference = references[0]
        assert reference.status == "resolved"
        assert reference.target_text == service.target_text
        assert reference.target is not None
        assert nodes[reference.target].path == service.target_file
        assert reference.evidence.file == service.file
        assert reference.evidence.start_line == reference.evidence.end_line == service.line
        lines = (fixture / service.file).read_text(encoding="utf-8").splitlines()
        assert lines[service.line - 1].strip() == service.text

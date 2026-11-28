"""A parsed TypeScript UI file imports a class from the core module."""

from typing import TYPE_CHECKING

import pytest

from driftguard.analyse.detectors.oversized_component import validate_oversized_finding
from driftguard.config import RepoConfig, Snapshots
from driftguard.model.graph import build_graph
from driftguard.model.modules import build_modules
from driftguard.model.types import Snapshot
from driftguard.parse.config import ConfigIndex
from driftguard.parse.driver import parse_sources
from driftguard.parse.resolve.typescript import resolve_typescript
from driftguard.schema import Evidence, Fact, Finding

if TYPE_CHECKING:
    from collections.abc import Mapping

    from driftguard.model.types import ModelGraph

SHA = "a" * 40
TARGET = "class:core/Engine.ts"
CLIENT = "class:ui/Screen.ts"
IMPORT_FILE = "ui/Screen.ts"
SOURCES: dict[str, bytes] = {
    "core/Engine.ts": b"export class Engine {\n  run() { return 1; }\n}\n",
    IMPORT_FILE: b'import { Engine } from "../core/Engine";\nexport const screen = new Engine();\n',
}
REPO = RepoConfig(
    id="size-demo",
    url="https://example.com/size-demo",
    role="robustness",
    snapshots=Snapshots(head=SHA),
    languages=("typescript",),
)
CONFIGS = ConfigIndex(manifests=("core/package.json", "ui/package.json"))


def _graph(sources: Mapping[str, bytes] = SOURCES) -> ModelGraph:
    files = parse_sources(sources.items(), workers=1).files
    refs = resolve_typescript(files, CONFIGS)
    return build_graph(
        Snapshot(name="head", sha=SHA, committed_at="2026-11-28T10:00:00Z"),
        files,
        refs,
        build_modules(REPO, files, CONFIGS),
    )


def _finding(graph: ModelGraph) -> Finding:
    target = next(node for node in graph.nodes if node.id == TARGET)
    incoming = [edge for edge in graph.edges if edge.src == CLIENT and edge.dst == TARGET]
    assert len(incoming) == 1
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
            Fact(name="incoming_references", value=incoming[0].weight, unit="references"),
            Fact(name="loc", value=target.metrics.loc, unit="lines"),
        ),
        tactics=("split_module",),
        first_inspection="Inspect the Engine import in ui/Screen.ts:1.",
    )


def _reader(sha: str, path: str) -> bytes | None:
    return SOURCES.get(path) if sha == SHA else None


def test_parsed_outside_import_has_a_concrete_witness() -> None:
    graph = _graph()
    assert any(
        edge.src == CLIENT and edge.dst == TARGET and edge.weight == 2 for edge in graph.edges
    )
    finding = _finding(graph)
    assert validate_oversized_finding(finding, graph, SHA, _reader) is finding


def test_import_from_same_module_does_not_prove_outside_exposure() -> None:
    sources = {
        "core/Engine.ts": SOURCES["core/Engine.ts"],
        "core/Screen.ts": b'import { Engine } from "./Engine";\nnew Engine();\n',
    }
    graph = _graph(sources)
    finding = _finding(_graph())
    with pytest.raises(ValueError, match="no outside-module incoming"):
        validate_oversized_finding(finding, graph, SHA, _reader)


def test_evidence_outside_resolved_incoming_edge_is_rejected() -> None:
    graph = _graph()
    finding = _finding(graph).model_copy(
        update={"evidence": (Evidence(file=IMPORT_FILE, start_line=3, end_line=3),)}
    )
    with pytest.raises(ValueError, match="does not back"):
        validate_oversized_finding(finding, graph, SHA, _reader)


def test_size_fact_must_match_parsed_graph_metrics() -> None:
    graph = _graph()
    finding = _finding(graph)
    finding = finding.model_copy(
        update={"facts": (finding.facts[0], Fact(name="loc", value=999, unit="lines"))}
    )
    with pytest.raises(ValueError, match="size fact disagrees"):
        validate_oversized_finding(finding, graph, SHA, _reader)


def test_import_source_must_exist_at_snapshot() -> None:
    graph = _graph()
    with pytest.raises(ValueError, match="source path missing"):
        validate_oversized_finding(_finding(graph), graph, SHA, lambda _sha, _path: None)

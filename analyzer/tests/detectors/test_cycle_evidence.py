"""Two parsed TypeScript modules import each other through real exports."""

from typing import TYPE_CHECKING

import pytest

from driftguard.analyse.detectors.dependency_cycle import validate_cycle_finding
from driftguard.config import RepoConfig, Snapshots
from driftguard.model.graph import build_graph
from driftguard.model.modules import build_modules
from driftguard.model.types import Snapshot
from driftguard.parse.config import ConfigIndex
from driftguard.parse.driver import parse_sources
from driftguard.parse.resolve.typescript import resolve_typescript
from driftguard.schema import Evidence, Fact, Finding

if TYPE_CHECKING:
    from collections.abc import Callable, Mapping

    from driftguard.model.types import ModelGraph

SHA = "a" * 40
APP = "module:app"
DB = "module:db"
SOURCES: dict[str, bytes] = {
    "app/main.ts": b'import { save } from "../db/store";\nexport const config = 1;\nsave();\n',
    "db/store.ts": b"""import { config } from "../app/main";
export function save() { return config; }
""",
}
REPO = RepoConfig(
    id="cycle-demo",
    url="https://example.com/cycle-demo",
    role="robustness",
    snapshots=Snapshots(head=SHA),
    languages=("typescript",),
)
CONFIGS = ConfigIndex(manifests=("app/package.json", "db/package.json"))


def _graph(sources: Mapping[str, bytes] = SOURCES) -> ModelGraph:
    files = parse_sources(sources.items(), workers=1).files
    refs = resolve_typescript(files, CONFIGS)
    return build_graph(
        Snapshot(name="head", sha=SHA, committed_at="2026-11-28T10:00:00Z"),
        files,
        refs,
        build_modules(REPO, files, CONFIGS),
    )


def _finding() -> Finding:
    return Finding(
        id=f"cycle:{APP}+{DB}",
        type="dependency_cycle",
        label="structural_observation",
        dimension="structure",
        level="module",
        title="app and db depend on each other",
        group="app",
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


def test_parsed_two_module_cycle_has_a_witness_for_each_arrow() -> None:
    graph = _graph()
    assert {(e.src, e.dst) for e in graph.edges if e.level == "module"} == {
        (APP, DB),
        (DB, APP),
    }
    finding = _finding()
    assert (
        validate_cycle_finding(finding, graph, (APP, DB, APP), SHA, _read_blob(SOURCES)) is finding
    )


def test_removing_return_import_breaks_the_cycle() -> None:
    sources = {
        **SOURCES,
        "db/store.ts": b"export function save() { return 1; }\n",
    }
    with pytest.raises(ValueError, match="has no module edge"):
        validate_cycle_finding(
            _finding(), _graph(sources), (APP, DB, APP), SHA, _read_blob(sources)
        )


def test_module_absent_from_parsed_graph_rejects_cycle() -> None:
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
    with pytest.raises(ValueError, match="source span exceeds"):
        validate_cycle_finding(
            _finding(),
            _graph(),
            (APP, DB, APP),
            SHA,
            _read_blob({**SOURCES, "db/store.ts": b""}),
        )

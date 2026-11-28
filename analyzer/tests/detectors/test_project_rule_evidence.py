"""Parsed Java injection and TypeScript import against pinned rule text."""

from typing import TYPE_CHECKING

import pytest

from driftguard.analyse.detectors.project_rule import RuleSpec, validate_project_rule_finding
from driftguard.config import RepoConfig, Snapshots
from driftguard.model.graph import build_graph
from driftguard.model.modules import build_modules
from driftguard.model.types import Snapshot
from driftguard.parse.config import ConfigIndex
from driftguard.parse.driver import parse_sources
from driftguard.parse.resolve.java import resolve_java
from driftguard.parse.resolve.typescript import resolve_typescript
from driftguard.schema import Evidence, Fact, Finding

if TYPE_CHECKING:
    from collections.abc import Callable, Mapping

    from driftguard.model.types import ModelGraph, ResolvedRef

SHA = "a" * 40
JAVA_PATH = "src/OrderService.java"
RULE_PATH = "docs/server-guidelines.md"
JAVA_SOURCES: dict[str, bytes] = {
    JAVA_PATH: b"package demo;\n@Service class OrderService {\n  @Autowired EntityManager em;\n}\n",
    "src/EntityManager.java": b"package demo;\npublic class EntityManager {}\n",
    RULE_PATH: b"Services must use repositories, not direct EntityManager injection.\n",
}
JAVA_RULE = RuleSpec(
    id="no-direct-entity-manager",
    document_path=RULE_PATH,
    document_line=1,
    roles=("service", "controller"),
    forbidden_targets=("EntityManager", "EntityManagerFactory"),
    status="resolved",
    kind="type_ref",
    usage="injects",
)
TS_RULE = RuleSpec(
    id="typeorm-persistence-boundary",
    document_path="AGENTS.md",
    document_line=1,
    roles=("service", "controller", "handler", "command", "factory"),
    forbidden_targets=("@n8n/typeorm",),
    status="external",
    kind="import",
    exempt_path_prefixes=("packages/db/",),
)


def _parsed_program(sources: Mapping[str, bytes], language: str) -> tuple[ModelGraph, ResolvedRef]:
    files = parse_sources(sources.items(), workers=1).files
    assert all(file.parse_errors == 0 for file in files)
    configs = ConfigIndex(
        manifests=("pom.xml", "packages/api/package.json", "packages/db/package.json")
    )
    repo = RepoConfig(
        id="rule-demo",
        url="https://example.com/rule-demo",
        role="robustness",
        snapshots=Snapshots(head=SHA),
        languages=("java", "typescript"),
    )
    refs = resolve_java(files) if language == "java" else resolve_typescript(files, configs)
    graph = build_graph(
        Snapshot(name="head", sha=SHA, committed_at="2026-11-28T10:00:00Z"),
        files,
        refs,
        build_modules(repo, files, configs),
    )
    assert len(refs) == 1
    return graph, refs[0]


def _finding(ref: ResolvedRef, rule: RuleSpec) -> Finding:
    return Finding(
        id=f"rule:{rule.id}:{ref.id}",
        type="project_rule",
        label="project_rule_violated",
        dimension="structure",
        level="class",
        title=f"Forbidden use in {ref.file}",
        rule_id=rule.id,
        group="demo",
        nodes=(ref.source,),
        evidence=(Evidence(file=ref.file, start_line=ref.line, end_line=ref.line),),
        reference_ids=(ref.id,),
        facts=(Fact(name="forbidden_uses", value=1, unit="references"),),
        tactics=("use_an_intermediary",),
        first_inspection=f"Inspect the forbidden use at {ref.file}:{ref.line}.",
    )


def _reader(sources: Mapping[str, bytes]) -> Callable[[str, str], bytes | None]:
    def read_blob(sha: str, path: str) -> bytes | None:
        return sources.get(path) if sha == SHA else None

    return read_blob


def test_parsed_java_injection_has_a_rule_and_use_witness() -> None:
    graph, ref = _parsed_program(JAVA_SOURCES, "java")
    assert (ref.status, ref.target_text, ref.usage) == ("resolved", "EntityManager", "injects")
    assert any(node.id == ref.source and node.role == "service" for node in graph.nodes)
    finding = _finding(ref, JAVA_RULE)
    assert (
        validate_project_rule_finding(finding, graph, ref, JAVA_RULE, SHA, _reader(JAVA_SOURCES))
        is finding
    )


def test_unresolved_java_type_cannot_prove_rule_breach() -> None:
    sources = {
        path: blob for path, blob in JAVA_SOURCES.items() if path != "src/EntityManager.java"
    }
    graph, ref = _parsed_program(sources, "java")
    assert ref.status == "unresolved"
    with pytest.raises(ValueError, match="not a supported resolved"):
        validate_project_rule_finding(
            _finding(ref, JAVA_RULE), graph, ref, JAVA_RULE, SHA, _reader(sources)
        )


def test_rule_text_must_exist_at_pinned_sha() -> None:
    graph, ref = _parsed_program(JAVA_SOURCES, "java")
    sources = {path: blob for path, blob in JAVA_SOURCES.items() if path != RULE_PATH}
    with pytest.raises(ValueError, match="source path missing"):
        validate_project_rule_finding(
            _finding(ref, JAVA_RULE), graph, ref, JAVA_RULE, SHA, _reader(sources)
        )


def test_parsed_typeorm_named_import_is_supported_but_adapter_is_exempt() -> None:
    path = "packages/api/order.service.ts"
    sources = {
        path: b"import { Entity } from '@n8n/typeorm';\nexport class OrderService {}\n",
        "AGENTS.md": b"TypeORM imports belong in persistence adapters.\n",
    }
    graph, ref = _parsed_program(sources, "typescript")
    assert (ref.status, ref.target_text, ref.kind) == ("external", "@n8n/typeorm#Entity", "import")
    finding = _finding(ref, TS_RULE)
    assert (
        validate_project_rule_finding(finding, graph, ref, TS_RULE, SHA, _reader(sources))
        is finding
    )

    adapter = "packages/db/order.service.ts"
    adapter_sources = {adapter: sources[path], "AGENTS.md": sources["AGENTS.md"]}
    adapter_graph, adapter_ref = _parsed_program(adapter_sources, "typescript")
    with pytest.raises(ValueError, match="exempt"):
        validate_project_rule_finding(
            _finding(adapter_ref, TS_RULE),
            adapter_graph,
            adapter_ref,
            TS_RULE,
            SHA,
            _reader(adapter_sources),
        )


def test_handler_filename_is_a_rule_role_in_real_graph() -> None:
    path = "packages/api/order.handler.ts"
    sources = {
        path: b"import { Entity } from '@n8n/typeorm';\nexport class OrderHandler {}\n",
        "AGENTS.md": b"TypeORM imports belong in persistence adapters.\n",
    }
    graph, ref = _parsed_program(sources, "typescript")
    assert any(node.id == ref.source and node.role == "handler" for node in graph.nodes)
    finding = _finding(ref, TS_RULE)
    assert (
        validate_project_rule_finding(finding, graph, ref, TS_RULE, SHA, _reader(sources))
        is finding
    )

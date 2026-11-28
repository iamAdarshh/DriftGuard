"""A documented rule plus an exact forbidden reference at a source line."""

import pytest

from driftguard.analyse.detectors.project_rule import RuleSpec, validate_project_rule_finding
from driftguard.model.types import ModelGraph, Node, NodeMetrics, ResolvedRef, Snapshot
from driftguard.schema import Evidence, Fact, Finding

SHA = "a" * 40
METRICS = NodeMetrics(loc=3, types=1, methods=1, complexity_sum=0, complexity_max=0)
JAVA_PATH = "src/OrderService.java"
RULE_PATH = "docs/server-guidelines.md"
SOURCES = {
    JAVA_PATH: b"class OrderService {\n  @Inject EntityManager em;\n}\n",
    RULE_PATH: b"Services must use repositories, not direct EntityManager injection.\n",
}


def _node(id: str, path: str, role: str) -> Node:
    return Node(
        id=id,
        level="class",
        parent="package:src",
        name=id,
        path=path,
        language="java",
        role=role,  # pyright: ignore[reportArgumentType] -- test roles are validated at runtime
        metrics=METRICS,
    )


def _java_inputs() -> tuple[ModelGraph, ResolvedRef, RuleSpec]:
    graph = ModelGraph(
        snapshot=Snapshot(name="head", sha=SHA, committed_at="2026-11-28T10:00:00Z"),
        nodes=(
            _node("class:EntityManager", "src/EntityManager.java", "other"),
            _node("class:OrderService", JAVA_PATH, "service"),
        ),
        edges=(),
    )
    reference = ResolvedRef(
        id="r-123456789abc",
        source="class:OrderService",
        target="class:EntityManager",
        target_text="EntityManager",
        kind="type_ref",
        status="resolved",
        file=JAVA_PATH,
        line=2,
        usage="injects",
    )
    rule = RuleSpec(
        id="no-direct-entity-manager",
        document_path=RULE_PATH,
        document_line=1,
        roles=("service", "controller"),
        forbidden_targets=("EntityManager", "EntityManagerFactory"),
        status="resolved",
        kind="type_ref",
        usage="injects",
    )
    return graph, reference, rule


def _finding(ref: ResolvedRef, rule: RuleSpec) -> Finding:
    return Finding(
        id=f"rule:{rule.id}:{ref.id}",
        type="project_rule",
        label="project_rule_violated",
        dimension="structure",
        level="class",
        title="OrderService injects EntityManager directly",
        rule_id=rule.id,
        group="orders",
        nodes=(ref.source,),
        evidence=(Evidence(file=ref.file, start_line=ref.line, end_line=ref.line),),
        reference_ids=(ref.id,),
        facts=(Fact(name="forbidden_uses", value=1, unit="references"),),
        tactics=("use_an_intermediary",),
        first_inspection=f"Inspect the forbidden use at {ref.file}:{ref.line}.",
    )


def _reader(sha: str, path: str) -> bytes | None:
    return SOURCES.get(path) if sha == SHA else None


def test_documented_java_injection_has_a_rule_and_use_witness() -> None:
    graph, ref, rule = _java_inputs()
    finding = _finding(ref, rule)
    assert validate_project_rule_finding(finding, graph, ref, rule, SHA, _reader) is finding


def test_unresolved_reference_cannot_prove_rule_breach() -> None:
    graph, ref, rule = _java_inputs()
    ref = ResolvedRef(
        id=ref.id,
        source=ref.source,
        target=None,
        target_text=ref.target_text,
        kind=ref.kind,
        status="unresolved",
        file=ref.file,
        line=ref.line,
        usage=ref.usage,
    )
    with pytest.raises(ValueError, match="not a supported resolved"):
        validate_project_rule_finding(_finding(ref, rule), graph, ref, rule, SHA, _reader)


def test_rule_text_must_exist_at_the_pinned_sha() -> None:
    graph, ref, rule = _java_inputs()

    def missing_rule(sha: str, path: str) -> bytes | None:
        return SOURCES.get(path) if sha == SHA and path != RULE_PATH else None

    with pytest.raises(ValueError, match="source path missing"):
        validate_project_rule_finding(_finding(ref, rule), graph, ref, rule, SHA, missing_rule)


def test_explicit_typeorm_import_in_service_is_supported_but_adapter_is_exempt() -> None:
    path = "packages/api/order.service.ts"
    docs = "AGENTS.md"
    SOURCES[path] = b"import { Entity } from '@n8n/typeorm';\n"
    SOURCES[docs] = b"TypeORM imports belong in persistence adapters.\n"
    graph = ModelGraph(
        snapshot=Snapshot(name="head", sha=SHA, committed_at="2026-11-28T10:00:00Z"),
        nodes=(_node("class:OrderService", path, "service"),),
        edges=(),
    )
    ref = ResolvedRef(
        id="r-abcdef123456",
        source="class:OrderService",
        target=None,
        target_text="@n8n/typeorm",
        kind="import",
        status="external",
        file=path,
        line=1,
    )
    rule = RuleSpec(
        id="typeorm-persistence-boundary",
        document_path=docs,
        document_line=1,
        roles=("service", "controller", "handler", "command", "factory"),
        forbidden_targets=("@n8n/typeorm",),
        status="external",
        kind="import",
        exempt_path_prefixes=("packages/db/",),
    )
    finding = _finding(ref, rule)
    assert validate_project_rule_finding(finding, graph, ref, rule, SHA, _reader) is finding

    handler_path = "packages/api/order.handler.ts"
    SOURCES[handler_path] = SOURCES[path]
    handler_graph = ModelGraph(
        snapshot=graph.snapshot,
        nodes=(_node("class:OrderService", handler_path, "other"),),
        edges=(),
    )
    handler_ref = ResolvedRef(
        id=ref.id,
        source=ref.source,
        target=None,
        target_text=ref.target_text,
        kind=ref.kind,
        status=ref.status,
        file=handler_path,
        line=1,
    )
    handler_finding = _finding(handler_ref, rule)
    assert (
        validate_project_rule_finding(
            handler_finding, handler_graph, handler_ref, rule, SHA, _reader
        )
        is handler_finding
    )

    adapter_path = "packages/db/order.service.ts"
    SOURCES[adapter_path] = SOURCES[path]
    adapter_graph = ModelGraph(
        snapshot=graph.snapshot,
        nodes=(_node("class:OrderService", adapter_path, "service"),),
        edges=(),
    )
    adapter_ref = ResolvedRef(
        id=ref.id,
        source=ref.source,
        target=None,
        target_text=ref.target_text,
        kind=ref.kind,
        status=ref.status,
        file=adapter_path,
        line=1,
    )
    with pytest.raises(ValueError, match="exempt"):
        validate_project_rule_finding(
            _finding(adapter_ref, rule), adapter_graph, adapter_ref, rule, SHA, _reader
        )

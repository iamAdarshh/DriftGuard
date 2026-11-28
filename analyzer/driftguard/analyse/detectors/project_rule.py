"""Provenance checks for a use that breaches a documented project rule."""

from dataclasses import dataclass
from typing import TYPE_CHECKING, Literal

from driftguard.analyse.evidence import ReadBlob, span_keys, validate_basics, validate_spans
from driftguard.schema import Evidence

if TYPE_CHECKING:
    from driftguard.model.types import ModelGraph, ResolvedRef
    from driftguard.schema import Finding


@dataclass(frozen=True, slots=True)
class RuleSpec:
    id: str
    document_path: str
    document_line: int
    roles: tuple[str, ...]  # graph roles or n8n file suffixes (handler, command, factory)
    forbidden_targets: tuple[str, ...]
    status: Literal["resolved", "external"]
    kind: Literal["import", "type_ref"]
    usage: Literal["injects"] | None = None
    exempt_path_prefixes: tuple[str, ...] = ()


def validate_project_rule_finding(
    finding: Finding,
    graph: ModelGraph,
    reference: ResolvedRef,
    rule: RuleSpec,
    report_sha: str,
    read_blob: ReadBlob,
) -> Finding:
    """Verify rule documentation, source role and the exact forbidden use site."""
    validate_basics(finding, graph, report_sha)
    if finding.type != "project_rule" or finding.level != "class":
        raise ValueError("expected a class-level project-rule finding")
    if finding.label != "project_rule_violated" or finding.dimension != "structure":
        raise ValueError("project rule has the wrong evidence classification")
    if finding.rule_id != rule.id or finding.id != f"rule:{rule.id}:{reference.id}":
        raise ValueError("project-rule finding needs a stable ID and configured rule")
    if finding.tactics != ("use_an_intermediary",):
        raise ValueError("project-rule tactic must use an intermediary")
    if finding.nodes != (reference.source,) or finding.reference_ids != (reference.id,):
        raise ValueError("project-rule finding must cite its source and reference ID")
    node = next((n for n in graph.nodes if n.id == reference.source), None)
    if node is None or node.level != "class" or node.path != reference.file:
        raise ValueError("rule use source is absent from the graph")
    applicable_role = node.role in rule.roles or any(
        reference.file.endswith(f".{role}.ts") for role in rule.roles
    )
    if not applicable_role or any(
        reference.file.startswith(prefix) for prefix in rule.exempt_path_prefixes
    ):
        raise ValueError("rule use is outside configured roles or exempt")
    if reference.status != rule.status or reference.kind != rule.kind:
        raise ValueError("rule use is not a supported resolved or explicit external reference")
    if rule.usage is not None and reference.usage != rule.usage:
        raise ValueError("rule use does not have the required usage")
    if rule.status == "resolved" and (
        reference.target is None or reference.target not in {n.id for n in graph.nodes}
    ):
        raise ValueError("resolved rule target is absent from the graph")
    if not any(
        reference.target_text == target
        or reference.target_text.startswith(target + "/")
        or reference.target_text.startswith(target + "#")
        for target in rule.forbidden_targets
    ):
        raise ValueError("rule use does not name a forbidden target")
    if span_keys(finding.evidence) != ((reference.file, reference.line, reference.line),):
        raise ValueError("project-rule evidence must cite the exact use line")
    validate_spans(finding.evidence, report_sha, read_blob)
    rule_evidence = Evidence(
        file=rule.document_path, start_line=rule.document_line, end_line=rule.document_line
    )
    validate_spans((rule_evidence,), report_sha, read_blob)
    document = read_blob(report_sha, rule.document_path)
    if document is None or not document.splitlines()[rule.document_line - 1].strip():
        raise ValueError("rule document line must contain text")
    return finding

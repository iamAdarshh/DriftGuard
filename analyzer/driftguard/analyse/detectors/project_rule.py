"""Provenance checks for a use that breaches a documented project rule."""

from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Literal

from driftguard import schema
from driftguard.analyse.evidence import ReadBlob, span_keys, validate_basics, validate_spans
from driftguard.schema import Evidence

if TYPE_CHECKING:
    from driftguard.model.types import ModelGraph, Node, ParsedFile, ResolvedRef
    from driftguard.pipeline import AnalysisContext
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
    use = (reference.file, reference.line, reference.line)
    document_key = (rule.document_path, rule.document_line, rule.document_line)
    if span_keys(finding.evidence) not in ((use,), tuple(sorted((use, document_key)))):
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


# A rule is active only when its documentation is present in the pinned tree.
# The fixture paths are last so the same configuration exercises real programs.
_RULES: dict[str, RuleSpec] = {
    "artemis": RuleSpec(
        id="no-direct-entity-manager",
        document_path="CLAUDE.md",
        document_line=1,
        roles=("service", "controller", "component", "config"),
        forbidden_targets=(
            "EntityManager",
            "EntityManagerFactory",
            "jakarta.persistence.EntityManager",
            "jakarta.persistence.EntityManagerFactory",
            "javax.persistence.EntityManager",
            "javax.persistence.EntityManagerFactory",
        ),
        status="external",
        kind="type_ref",
        usage="injects",
    ),
    "n8n": RuleSpec(
        id="typeorm-persistence-boundary",
        document_path="AGENTS.md",
        document_line=1,
        roles=("service", "controller", "handler", "command", "factory"),
        forbidden_targets=("@n8n/typeorm",),
        status="external",
        kind="import",
        exempt_path_prefixes=("packages/@n8n/db/", "packages/db/"),
    ),
}
_DOCUMENTS: dict[str, tuple[str, ...]] = {
    "artemis": (
        "CLAUDE.md",
        "AGENTS.md",
        "documentation/docs/developer/guidelines/server-development.mdx",
        "documentation/docs/developer/guidelines/caching.mdx",
        "docs/server-guidelines.md",
    ),
    "n8n": ("AGENTS.md",),
}
_FIXTURE_RULES = {
    "fixture-artemis-entity-manager": "artemis",
    "fixture-n8n-typeorm-boundary": "n8n",
}


def _documented_rule(context: AnalysisContext, repo_id: str) -> RuleSpec | None:
    template = _RULES[repo_id]
    for path in _DOCUMENTS[repo_id]:
        blob = context.read_blob(context.graph.snapshot.sha, path)
        if blob is None:
            continue
        for line, raw in enumerate(blob.decode("utf-8", "replace").splitlines(), 1):
            lower = raw.lower()
            relevant = (
                "entitymanager" in lower and ("inject" in lower or "field" in lower)
                if repo_id == "artemis"
                else "@n8n/typeorm" in lower and "persistence" in lower
            )
            if relevant:
                return replace(template, document_path=path, document_line=line)
    return None


def _applicable_reference(ref: ResolvedRef, file: ParsedFile, repo_id: str) -> bool:
    if repo_id == "n8n":
        return (
            ref.kind == "import"
            and ref.status in ("resolved", "external")
            and (
                ref.target_text == "@n8n/typeorm"
                or ref.target_text.startswith(("@n8n/typeorm/", "@n8n/typeorm#"))
            )
        )
    if (
        ref.kind != "type_ref"
        or ref.usage != "injects"
        or ref.status not in ("resolved", "external")
    ):
        return False
    names = {"EntityManager", "EntityManagerFactory"}
    qualified = {
        f"{prefix}.{name}"
        for prefix in ("jakarta.persistence", "javax.persistence")
        for name in names
    }
    if ref.target_text not in names | qualified:
        return False
    if ref.status == "resolved":
        return ref.target is not None and any(
            ref.target.startswith(f"class:{name}") for name in qualified
        )
    return ref.target_text in qualified or any(
        imp.target in qualified and imp.target.endswith("." + ref.target_text)
        for imp in file.imports
    )


def _group(node: Node, by_id: dict[str, Node]) -> str | None:
    current = node
    while current.level != "module":
        if current.parent is None or current.parent not in by_id:
            return None
        current = by_id[current.parent]
    return current.parent


class ProjectRuleDetector:
    """One documented-rule matcher configured for Artemis and n8n."""

    def detect(self, context: AnalysisContext) -> tuple[schema.Finding, ...]:
        repo_id = _FIXTURE_RULES.get(context.repo.id, context.repo.id)
        if repo_id not in _RULES:
            return ()
        rule = _documented_rule(context, repo_id)
        if rule is None:
            return ()
        by_id = {node.id: node for node in context.graph.nodes}
        files = {file.path: file for file in context.files}
        # Entity and repository declarations are documented n8n exceptions.
        adapter_paths = {
            file.path
            for file in context.files
            if any(
                annotation.rpartition(".")[2] == "Entity"
                for decl in file.types
                for annotation in decl.annotations
            )
        }
        adapter_paths.update(
            ref.file
            for ref in context.refs
            if ref.usage == "extends"
            and ref.status in ("resolved", "external")
            and ref.target_text.rpartition(".")[2] in ("Repository", "BaseRepository")
        )
        findings: list[schema.Finding] = []
        for ref in sorted(context.refs, key=lambda item: item.id):
            node = by_id.get(ref.source)
            file = files.get(ref.file)
            if node is None or file is None or node.path != ref.file:
                continue
            if node.role not in rule.roles or any(
                ref.file.startswith(prefix) for prefix in rule.exempt_path_prefixes
            ):
                continue
            if repo_id == "n8n" and ref.file in adapter_paths:
                continue
            if not _applicable_reference(ref, file, repo_id):
                continue
            group = _group(node, by_id)
            if group is None:
                continue
            supported_rule = replace(rule, status=ref.status)
            finding = schema.Finding(
                id=f"rule:{rule.id}:{ref.id}",
                type="project_rule",
                label="project_rule_violated",
                dimension="structure",
                level="class",
                title=(f"{node.name} uses {ref.target_text} across the documented boundary"),
                rule_id=rule.id,
                group=group,
                nodes=(node.id,),
                evidence=tuple(
                    sorted(
                        (
                            schema.Evidence(file=ref.file, start_line=ref.line, end_line=ref.line),
                            schema.Evidence(
                                file=rule.document_path,
                                start_line=rule.document_line,
                                end_line=rule.document_line,
                            ),
                        ),
                        key=lambda item: (item.file, item.start_line, item.end_line),
                    )
                ),
                reference_ids=(ref.id,),
                facts=(schema.Fact(name="forbidden_uses", value=1, unit="references"),),
                tactics=("use_an_intermediary",),
                first_inspection=(
                    f"Inspect {ref.file}:{ref.line} against the rule at "
                    f"{rule.document_path}:{rule.document_line}."
                ),
            )
            findings.append(
                validate_project_rule_finding(
                    finding,
                    context.graph,
                    ref,
                    supported_rule,
                    context.graph.snapshot.sha,
                    context.read_blob,
                )
            )
        return tuple(findings)

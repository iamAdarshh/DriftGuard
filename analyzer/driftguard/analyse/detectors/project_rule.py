"""Provenance checks for a use that breaches a documented project rule."""

from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace
from typing import TYPE_CHECKING, Literal

import orjson

from driftguard import schema
from driftguard.analyse.evidence import (
    ReadBlob,
    publish,
    span_keys,
    validate_basics,
    validate_spans,
)
from driftguard.schema import Evidence

if TYPE_CHECKING:
    from driftguard.model.types import ModelGraph, Node, ParsedFile, ResolvedRef
    from driftguard.pipeline import AnalysisContext
    from driftguard.schema import Finding


type RuleStatus = Literal["resolved", "external"]


@dataclass(frozen=True, slots=True)
class RuleSpec:
    id: str
    document_path: str
    document_line: int
    roles: tuple[str, ...]  # graph roles or n8n file suffixes (handler, command, factory)
    forbidden_targets: tuple[str, ...]
    status: RuleStatus | tuple[RuleStatus, ...]
    kind: Literal["import", "type_ref"]
    usage: Literal["injects"] | None = None
    exempt_path_prefixes: tuple[str, ...] = ()


def validate_project_rule_finding(
    finding: Finding,
    graph: ModelGraph,
    reference: ResolvedRef | Sequence[ResolvedRef],
    rule: RuleSpec,
    report_sha: str,
    read_blob: ReadBlob,
) -> Finding:
    """Verify rule documentation, source role and the exact forbidden use site.

    `reference` is one forbidden reference, or every forbidden reference on one
    source line (`import { In, Not } from '@n8n/typeorm'` is one use, one card).
    """
    references = tuple(reference) if isinstance(reference, Sequence) else (reference,)
    if not references:
        raise ValueError("project-rule finding needs a forbidden reference")
    ordered = tuple(sorted(references, key=lambda r: r.id))
    reference = ordered[0]
    if any(
        (r.source, r.file, r.line) != (reference.source, reference.file, reference.line)
        for r in ordered
    ):
        raise ValueError("one project-rule finding covers one source line")
    validate_basics(finding, graph, report_sha)
    if finding.type != "project_rule" or finding.level != "class":
        raise ValueError("expected a class-level project-rule finding")
    if finding.label != "project_rule_violated" or finding.dimension != "structure":
        raise ValueError("project rule has the wrong evidence classification")
    if finding.rule_id != rule.id or finding.id != f"rule:{rule.id}:{reference.id}":
        raise ValueError("project-rule finding needs a stable ID and configured rule")
    if finding.tactics != ("use_an_intermediary",):
        raise ValueError("project-rule tactic must use an intermediary")
    if finding.nodes != (reference.source,) or finding.reference_ids != tuple(
        r.id for r in ordered
    ):
        raise ValueError("project-rule finding must cite its source and reference IDs")
    by_id = {n.id: n for n in graph.nodes}
    node = by_id.get(reference.source)
    if node is None or node.level != "class" or node.path != reference.file:
        raise ValueError("rule use source is absent from the graph")
    applicable_role = node.role in rule.roles or any(
        reference.file.endswith(f".{role}.ts") for role in rule.roles
    )
    if not applicable_role or any(
        reference.file.startswith(prefix) for prefix in rule.exempt_path_prefixes
    ):
        raise ValueError("rule use is outside configured roles or exempt")
    for ref in ordered:
        _check_forbidden(ref, rule, by_id)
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


def _check_forbidden(ref: ResolvedRef, rule: RuleSpec, by_id: dict[str, Node]) -> None:
    statuses = rule.status if isinstance(rule.status, tuple) else (rule.status,)
    if ref.status not in statuses or ref.kind != rule.kind:
        raise ValueError("rule use is not a supported resolved or explicit external reference")
    if rule.usage is not None and ref.usage != rule.usage:
        raise ValueError("rule use does not have the required usage")
    if ref.status == "resolved" and (ref.target is None or ref.target not in by_id):
        raise ValueError("resolved rule target is absent from the graph")
    if not names_forbidden_target(ref, rule.forbidden_targets, by_id):
        raise ValueError("rule use does not name a forbidden target")
    if inside_forbidden_package(ref, rule.forbidden_targets, by_id):
        raise ValueError("the forbidden package's own code may use itself")


def names_forbidden_target(
    ref: ResolvedRef, forbidden: Sequence[str], by_id: dict[str, Node]
) -> bool:
    """The reference names a forbidden target, or resolves into a forbidden package.

    The second case covers re-exports: n8n's `@n8n/db` re-exports TypeORM's `In`,
    and the resolver follows the barrel to `packages/@n8n/typeorm/...`. The
    module node's name is the workspace package name, so nothing is guessed.
    """
    if any(
        ref.target_text == target or ref.target_text.startswith((target + "/", target + "#"))
        for target in forbidden
    ):
        return True
    module = _module_node(ref.target, by_id) if ref.status == "resolved" else None
    return module is not None and module.name in forbidden


def inside_forbidden_package(
    ref: ResolvedRef, forbidden: Sequence[str], by_id: dict[str, Node]
) -> bool:
    """The use sits in the forbidden package itself (TypeORM's own sources)."""
    module = _module_node(ref.source, by_id)
    return module is not None and module.name in forbidden


def _module_node(node_id: str | None, by_id: dict[str, Node]) -> Node | None:
    current = by_id.get(node_id) if node_id is not None else None
    while current is not None and current.level != "module":
        current = by_id.get(current.parent) if current.parent is not None else None
    return current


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
# Maintainers' own record of known violations (n8n `pnpm code-health`), at the
# same snapshot. A finding in a listed file is "known, baselined by maintainers".
BASELINES: dict[str, tuple[str, str]] = {
    "n8n": (".code-health-baseline.json", "typeorm-persistence-boundary"),
}


def baselined_files(repo_id: str, read: Callable[[str], bytes | None]) -> frozenset[str] | None:
    """Files the maintainers' baseline lists for the repo's rule; None without one."""
    spec = BASELINES.get(_FIXTURE_RULES.get(repo_id, repo_id))
    blob = read(spec[0]) if spec is not None else None
    if spec is None or blob is None:
        return None
    entries: dict[str, list[dict[str, object]]] = orjson.loads(blob).get("violations", {})
    return frozenset(
        path for path, items in entries.items() if any(x.get("rule") == spec[1] for x in items)
    )


_FIXTURE_RULES = {
    "fixture-artemis-entity-manager": "artemis",
    "fixture-n8n-typeorm-boundary": "n8n",
}


def _documented_rule(context: AnalysisContext, repo_id: str) -> RuleSpec | None:
    sha = context.graph.snapshot.sha
    return documented_rule(repo_id, lambda path: context.read_blob(sha, path))


def documented_rule(repo_id: str, read: Callable[[str], bytes | None]) -> RuleSpec | None:
    """The repo's rule, pointing at the line that documents it, or None if no
    document in the tree states it (then the rule is not checked at all).

    `repo_id` is a corpus id or a rule fixture id; `read(path)` reads one snapshot.
    """
    repo_id = _FIXTURE_RULES.get(repo_id, repo_id)
    if repo_id not in _RULES:
        return None
    template = _RULES[repo_id]
    for path in _DOCUMENTS[repo_id]:
        blob = read(path)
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


def _applicable_reference(
    ref: ResolvedRef, file: ParsedFile, repo_id: str, by_id: dict[str, Node]
) -> bool:
    if repo_id == "n8n":
        return (
            ref.kind == "import"
            and ref.status in ("resolved", "external")
            and names_forbidden_target(ref, _RULES["n8n"].forbidden_targets, by_id)
            and not inside_forbidden_package(ref, _RULES["n8n"].forbidden_targets, by_id)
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
        uses: dict[tuple[str, str, int], list[ResolvedRef]] = {}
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
            if not _applicable_reference(ref, file, repo_id, by_id):
                continue
            uses.setdefault((ref.source, ref.file, ref.line), []).append(ref)

        sha = context.graph.snapshot.sha
        known = baselined_files(context.repo.id, lambda path: context.read_blob(sha, path))
        # Every forbidden reference on one source line is one use and one card.
        supported_rule = replace(rule, status=("resolved", "external"))
        findings: list[schema.Finding] = []
        for (source, path, line), refs in sorted(uses.items()):
            node = by_id[source]
            group = _group(node, by_id)
            if group is None:
                continue
            names = [ref.target_text for ref in refs]
            shown = ", ".join(names[:3]) + (f" and {len(names) - 3} more" if len(names) > 3 else "")
            facts = [schema.Fact(name="forbidden_uses", value=len(refs), unit="references")]
            title = f"{node.name} uses {shown} across the documented boundary"
            if known is not None:
                facts.append(
                    schema.Fact(
                        name="in_maintainer_baseline", value=int(path in known), unit="file"
                    )
                )
                if path in known:
                    title += " (known, baselined by maintainers)"
            finding = schema.Finding(
                id=f"rule:{rule.id}:{refs[0].id}",
                type="project_rule",
                label="project_rule_violated",
                dimension="structure",
                level="class",
                title=title,
                rule_id=rule.id,
                group=group,
                nodes=(node.id,),
                evidence=tuple(
                    sorted(
                        (
                            schema.Evidence(file=path, start_line=line, end_line=line),
                            schema.Evidence(
                                file=rule.document_path,
                                start_line=rule.document_line,
                                end_line=rule.document_line,
                            ),
                        ),
                        key=lambda item: (item.file, item.start_line, item.end_line),
                    )
                ),
                reference_ids=tuple(ref.id for ref in refs),
                facts=tuple(facts),
                tactics=("use_an_intermediary",),
                first_inspection=(
                    f"Inspect {path}:{line} against the rule at "
                    f"{rule.document_path}:{rule.document_line}."
                ),
            )
            published = publish(
                validate_project_rule_finding,
                finding,
                context.graph,
                refs,
                supported_rule,
                context.graph.snapshot.sha,
                context.read_blob,
            )
            if published is not None:
                findings.append(published)
        return tuple(findings)

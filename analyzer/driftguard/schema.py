"""The `analysis.json` contract (PLAN 3.3): one document per repo and snapshot.

Source of truth for the viewer's types (`make types`). Change it only through
the `schema-change` skill: bump `SCHEMA_VERSION`, regenerate types, update mocks.

Files per run, in `results/<repo>/<sha>/`:
- `analysis.json`   (`Analysis`): meta, graph, findings, ranking, LLM output.
- `references.json` (`ReferenceTable`): every reference with its evidence,
  loaded on demand by the viewer (PLAN 3.3: large evidence tables on demand).

Determinism: every list is sorted as documented on its field; floats are
rounded to 6 decimals; `HASH_EXCLUDED` lists the only fields that may differ
between runs (wall-clock or LLM output).

Node ids: `<level>:<key>` (`group:core`, `module:packages/cli`,
`package:de.tum.cit.aet.artemis.exam`, `class:de.tum...ExamService`,
`class:src/main/webapp/app/a.ts`). Evidence line ranges are 1-based, inclusive,
in the blob at `meta.sha`.
"""

import argparse
import sys
from itertools import pairwise
from typing import Annotated, Any, Literal

import orjson
from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

SCHEMA_VERSION = "1.1.0"

# Paths (dotted, `[]` = every list item) excluded from the determinism hash.
HASH_EXCLUDED: tuple[str, ...] = (
    "generated_at",
    "meta.timings",
    "findings[].judgement",  # LLM output
    "summary",  # LLM output
    "ai_ledger",  # depends on cache hits
)


def _round6(value: float) -> float:
    return round(value, 6)


Ratio = Annotated[float, Field(ge=0.0, le=1.0), AfterValidator(_round6)]
Number = Annotated[float, AfterValidator(_round6)]
Sha = Annotated[str, Field(pattern=r"^[0-9a-f]{40}$")]

Language = Literal["java", "typescript"]
SnapshotName = Literal["head", "pre_ai"]
Level = Literal["group", "module", "package", "class"]
NodeRole = Literal[
    "controller",
    "service",
    "repository",
    "entity",
    "dto",
    "config",
    "component",  # Angular / UI component
    "handler",
    "command",
    "factory",
    "migration",
    "persistence",
    "other",
]
ReferenceKind = Literal["import", "type_ref", "static_import", "reexport", "dynamic"]
Usage = Literal["extends", "implements", "injects", "instantiates", "type_ref"]
ReferenceStatus = Literal["resolved", "external", "ambiguous", "unresolved", "parse_error"]
FindingType = Literal["dependency_cycle", "hotspot", "project_rule", "oversized_component"]
EvidenceLabel = Literal["project_rule_violated", "structural_observation", "maintenance_hypothesis"]
Dimension = Literal["structure", "change_risk"]
# Modifiability-tactics catalogue (Bass, Clements & Kazman); the only remedy vocabulary.
Tactic = Literal[
    "split_module",
    "increase_cohesion",
    "encapsulate",
    "use_an_intermediary",
    "restrict_dependencies",
    "abstract_common_services",
    "defer_binding",
]
JudgedTactic = Tactic | Literal["none", "insufficient_evidence"]
# Rough size of the first fix, as the LLM judge reads the cited code (schema 1.1).
Effort = Literal["small", "medium", "large"]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


# ---------------------------------------------------------------------- meta


class LanguageStats(_Model):
    language: Language
    files: int
    lines: int  # non-blank, non-comment lines analysed


class HistoryStats(_Model):
    since: str  # ISO date: 12 months before the snapshot commit (PLAN 3.1)
    commits: int  # qualifying non-merge commits touching analysed files
    excluded_bulk: int  # commits touching > 50 files
    excluded_bot: int  # bot-authored commits


class Coverage(_Model):
    """Resolver coverage (D1): resolved / (resolved + ambiguous + unresolved)."""

    resolved: int
    ambiguous: int
    unresolved: int
    external: int  # not part of the ratio
    parse_error: int
    ratio: Ratio | None  # None when nothing internal was referenced


class LanguageCoverage(_Model):
    language: Language
    coverage: Coverage
    target: Ratio  # Java 0.95, TypeScript 0.90


class Timings(_Model):
    """Wall-clock seconds per stage (excluded from the determinism hash)."""

    stages: dict[str, Number]  # git, parse, resolve, model, analyse, judge, emit
    total: Number
    lines_per_second: Number


class Meta(_Model):
    repo: str  # corpus id
    url: str
    snapshot: SnapshotName
    sha: Sha  # every evidence span refers to this commit
    committed_at: str  # ISO-8601 commit date
    tool_version: str
    parser_fingerprint: str  # parser revision + grammar versions
    branch_rules: dict[Language, str]  # versioned branch-point lists (PLAN 3.2)
    excludes: tuple[str, ...]  # sorted globs (defaults + repo extras), for the methods section
    languages: tuple[LanguageStats, ...]  # sorted by language
    history: HistoryStats
    coverage: tuple[LanguageCoverage, ...]  # sorted by language
    timings: Timings | None = None


# --------------------------------------------------------------------- graph


class Position(_Model):
    x: Number
    y: Number


class NodeMetrics(_Model):
    lines: int
    files: int
    classes: int
    methods: int
    max_branches: int  # most branch-heavy method inside the node
    commits: int  # qualifying commits in the history window (distinct)
    authors: int


class Node(_Model):
    id: str
    level: Level
    parent: str | None  # None only for groups
    name: str
    path: str  # file for classes, folder for packages and modules, "" for groups
    language: Language | None  # None for mixed nodes
    role: NodeRole | None = None  # classes only
    collapsed: bool = False  # group shown as one box with a member count (D2)
    metrics: NodeMetrics
    coverage: Coverage | None = None  # groups and modules
    position: Position | None = None  # precomputed layout (groups and modules)


class Edge(_Model):
    """A -> B: a source entity in A has a resolved reference into B (PLAN 3.3)."""

    id: str  # `<src>-><dst>`
    src: str
    dst: str
    level: Level
    references: int  # resolved references aggregated into this edge
    source_files: int  # distinct source files (PLAN 3.3)
    kinds: tuple[ReferenceKind, ...]  # sorted, unique
    type_only: bool  # every underlying reference is type-only


class Group(_Model):
    """Overview box (D2). Without a group map, one group per module."""

    id: str
    name: str
    modules: tuple[str, ...]  # sorted module node ids
    collapsed: bool = False


# ------------------------------------------------------------------ evidence


class Evidence(_Model):
    file: str
    start_line: int = Field(ge=1)
    end_line: int = Field(ge=1)

    @model_validator(mode="after")
    def _ordered(self) -> Evidence:
        if self.end_line < self.start_line:
            raise ValueError(f"evidence end before start: {self.file}")
        return self


class Reference(_Model):
    """One reference from source code (PLAN 3.2). Ambiguous is never guessed."""

    id: str  # stable: `r-<12 hex>` of (file, line, kind, target_text)
    source: str  # class node id
    target: str | None  # class node id when resolved
    target_text: str  # as written in the source
    kind: ReferenceKind
    usage: Usage | None = None  # in-code usage detail (e.g. injects)
    type_only: bool = False
    status: ReferenceStatus
    candidates: tuple[str, ...] = ()  # sorted node ids when ambiguous
    barrel_chain: tuple[str, ...] = ()  # files passed through, in order
    via_barrel: bool = False  # resolution stopped at a barrel (D1 fallback)
    evidence: Evidence


class ReferenceTable(_Model):
    schema_version: str = SCHEMA_VERSION
    repo: str
    sha: Sha
    references: tuple[Reference, ...]  # sorted by id
    edge_references: dict[str, tuple[str, ...]]  # edge id -> sorted reference ids


# ------------------------------------------------------------------ findings


class Fact(_Model):
    name: str  # snake_case, e.g. `incoming_references`
    value: Number
    unit: str  # e.g. "references", "commits", "branches", "lines"
    percentile: Ratio | None = None  # repo-relative, when meaningful


class Judgement(_Model):
    """LLM judge output (PLAN 6.1); validated, cached, excluded from the hash."""

    maintenance_task: str  # which maintenance task may be harder
    interpretation: str
    first_inspection: str
    uncertainty: str
    tactic: JudgedTactic
    evidence_ids: tuple[str, ...]  # cited reference ids / evidence spans, all validated
    # 1.1: size of the first fix and why; None for judgements from older prompts
    effort: Effort | None = None
    effort_reason: str | None = None
    model: str
    prompt_version: str


class Finding(_Model):
    id: str  # stable, e.g. `cycle:module:core+module:workflow`
    type: FindingType
    label: EvidenceLabel
    dimension: Dimension
    level: Level  # graph level the finding is about (a module loop is not a call chain)
    title: str
    rule_id: str | None = None  # project_rule findings: id of the documented rule
    group: str  # module group, for the Top-5 variety rule (D2)
    nodes: tuple[str, ...] = Field(min_length=1)  # sorted node ids
    evidence: tuple[Evidence, ...] = Field(min_length=1)  # sorted (file, start_line)
    reference_ids: tuple[str, ...] = ()  # sorted; e.g. the witness edges of a cycle
    commits: tuple[str, ...] = ()  # representative commit SHAs, sorted
    facts: tuple[Fact, ...]  # sorted by name; raw measurements on every card
    tactics: tuple[Tactic, ...] = ()  # allowed by PLAN 4.3 for this finding (may be empty)
    activity_percentile: Ratio | None = None  # D8 (None for verified rule breaches)
    exposure_percentile: Ratio | None = None
    score: Number | None = None  # mean of the two percentiles
    first_inspection: str  # deterministic text; the judge may refine it
    judgement: Judgement | None = None


class LedgerEntry(_Model):
    purpose: Literal["judge", "summary"]
    finding_id: str | None
    model: str
    input_tokens: int
    output_tokens: int
    cost_eur: Number | None = None
    cost_usd: Number | None = None
    cached: bool


class Summary(_Model):
    """One synthesis call per repo (PLAN 6.2); each claim cites a finding id."""

    text: str
    finding_ids: tuple[str, ...]
    model: str
    prompt_version: str


class Analysis(_Model):
    schema_version: str = SCHEMA_VERSION
    generated_at: str  # ISO-8601 wall clock (excluded from the hash)
    meta: Meta
    groups: tuple[Group, ...]  # sorted by id
    nodes: tuple[Node, ...]  # sorted by id
    edges: tuple[Edge, ...]  # sorted by (src, dst)
    findings: tuple[Finding, ...]  # sorted by (rank order, then id): see `ranking`
    ranking: tuple[str, ...] = Field(max_length=5)  # Top-5 finding ids, in order
    references_file: str = "references.json"
    summary: Summary | None = None
    ai_ledger: tuple[LedgerEntry, ...] = ()

    @model_validator(mode="after")
    def _consistent(self) -> Analysis:
        node_ids = [n.id for n in self.nodes]
        _require_sorted_unique(node_ids, "nodes by id")
        _require_sorted_unique([g.id for g in self.groups], "groups by id")
        _require_sorted_unique([(e.src, e.dst) for e in self.edges], "edges by (src, dst)")
        known = set(node_ids)
        for edge in self.edges:
            if edge.src not in known or edge.dst not in known:
                raise ValueError(f"edge {edge.id} points at an unknown node")
        finding_ids = {f.id for f in self.findings}
        if len(finding_ids) != len(self.findings):
            raise ValueError("duplicate finding ids")
        for finding in self.findings:
            if unknown := set(finding.nodes) - known:
                raise ValueError(f"finding {finding.id} cites unknown nodes {sorted(unknown)}")
        if missing := set(self.ranking) - finding_ids:
            raise ValueError(f"ranking names unknown findings {sorted(missing)}")
        return self


def _require_sorted_unique[K: (str, tuple[str, str])](keys: list[K], what: str) -> None:
    if any(not a < b for a, b in pairwise(keys)):
        raise ValueError(f"{what} must be sorted and unique")


def json_schema() -> dict[str, Any]:
    """JSON Schema for both files (input for the viewer's generated TS types)."""
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "title": "DriftGuard",
        "version": SCHEMA_VERSION,
        "oneOf": [{"$ref": "#/$defs/Analysis"}, {"$ref": "#/$defs/ReferenceTable"}],
        "$defs": _defs(),
    }


def _defs() -> dict[str, Any]:
    defs: dict[str, Any] = {}
    for model in (Analysis, ReferenceTable):
        schema = model.model_json_schema(ref_template="#/$defs/{model}")
        nested: dict[str, Any] = schema.pop("$defs", {})
        defs.update(nested)
        defs[model.__name__] = schema
    return dict(sorted(defs.items()))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="DriftGuard analysis.json contract")
    parser.add_argument("--json-schema", action="store_true", help="print the JSON Schema")
    args = parser.parse_args(argv)
    if not args.json_schema:
        parser.print_help()
        return 1
    sys.stdout.buffer.write(
        orjson.dumps(json_schema(), option=orjson.OPT_SORT_KEYS | orjson.OPT_INDENT_2) + b"\n"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

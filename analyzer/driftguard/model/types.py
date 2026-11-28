"""Internal hot-path types: the P1 -> P2 handoff (parse, git and model outputs).

These are NOT the `analysis.json` contract (that is `driftguard/schema.py`, pydantic).
They are frozen `msgspec.Struct`s: fast, immutable, and serialisable for the
per-file parse cache (`.cache/parse/`, keyed by content hash).

Conventions (determinism):
- Line numbers are 1-based and inclusive (`Span(start=3, end=7)` is lines 3..7).
- Paths are repo-relative POSIX paths (`src/main/java/.../Foo.java`).
- Every sequence is a tuple, already sorted when the struct is built:
  nodes by `id`, edges by `(src, dst)`, evidence by `(file, start, end)`,
  refs by `(line, kind, target)`, commits by `(timestamp, sha)`.
  `ModelGraph` and `History` check this on construction.

Node ids: `"<level>:<key>"`, built with `node_id()`:
- module:  the module name                    `module:exercise`
- package: Java package / TS folder path      `package:de.tum.cit.aet.artemis.exercise`
- class:   Java top-level type FQN / TS file  `class:de.tum...ExerciseService`, `class:src/app/a.ts`
"""

from itertools import pairwise
from typing import TYPE_CHECKING, Literal

import msgspec

if TYPE_CHECKING:
    from _typeshed import SupportsRichComparison

Language = Literal["java", "typescript"]
Level = Literal["group", "module", "package", "class"]
SnapshotName = Literal["head", "pre_ai"]

# Layer role of a class-level node, from annotations/decorators and naming.
Role = Literal[
    "controller",  # @RestController / @Controller
    "service",  # @Service, Angular @Injectable service
    "repository",  # @Repository, Spring Data interfaces
    "entity",  # @Entity, @Document
    "dto",  # *DTO, records used as DTOs
    "config",  # @Configuration
    "ui_component",  # Angular @Component / @Directive / @Pipe
    "http_client",  # Angular HttpClient usage site (component -> HttpClient bypass)
    "test",
    "other",
]

# How a type name is used in code (pass-1 index). Resolved references carry the
# PLAN 3.2 kind (`ReferenceKind`); `usage` keeps the detail rule detectors need,
# e.g. the Artemis EntityManager rule checks "injected into a Spring bean".
Usage = Literal[
    "extends",
    "implements",
    "injects",  # constructor / field DI (Spring, Angular)
    "instantiates",  # `new Foo()`
    "type_ref",  # field, parameter, return, generic or annotation type
]

# Import statements by kind (PLAN 3.2): `type_ref` is used for in-code `Ref`s.
ImportKind = Literal["import", "static_import", "reexport", "dynamic"]
# Kind of a resolved reference (PLAN 3.2).
ReferenceKind = Literal["import", "type_ref", "static_import", "reexport", "dynamic"]
ReferenceStatus = Literal["resolved", "external", "ambiguous", "unresolved", "parse_error"]

TypeKind = Literal["class", "interface", "enum", "record", "annotation", "file"]


class _Struct(msgspec.Struct, frozen=True, kw_only=True, gc=False):
    """Base: immutable, keyword-only, no GC tracking (no reference cycles)."""


class Span(_Struct, frozen=True):
    start: int
    end: int

    def __post_init__(self) -> None:
        if self.start < 1 or self.end < self.start:
            raise ValueError(f"invalid span {self.start}..{self.end}")


class Evidence(_Struct, frozen=True):
    """A code location backing an edge or finding."""

    file: str
    span: Span


# ---------------------------------------------------------------- parse/ output


class ImportedName(_Struct, frozen=True):
    """One TS binding: `import {A as B}` -> imported="A", local="B".

    Default imports use imported="default"; namespace imports and `export * as ns`
    use imported="*". For re-exports, `local` is the exported name.
    """

    imported: str
    local: str
    type_only: bool = False  # `import { type A }`


class Import(_Struct, frozen=True):
    """A raw import / re-export / dynamic-import specifier (resolved in pass 2)."""

    target: str  # as written: `de.tum.Foo`, `de.tum.*`, `../shared/foo.service`, `@n8n/db`
    line: int
    kind: ImportKind = "import"
    is_wildcard: bool = False  # Java `.*`, TS `export * from` (all names, unqualified)
    type_only: bool = False  # TS `import type ...` / `export type ... from`
    names: tuple[ImportedName, ...] = ()  # TS bindings, sorted by (local, imported)


class ExportedName(_Struct, frozen=True):
    """A name a TS file exports itself: `export class X` -> ("X", "X").

    `local` is the binding it exports; if that binding is an import, the resolver
    follows it (barrels written as `import {A} from './a'; export {A}`).
    """

    exported: str  # "default" for default exports
    local: str


class Method(_Struct, frozen=True):
    name: str
    signature: str  # one line, used in LLM evidence packs
    span: Span
    branches: int  # decision points from the AST (versioned per-language list)
    is_public: bool


class Ref(_Struct, frozen=True):
    """A type name used in code by a type declared in this file (unresolved)."""

    src: str  # FQN (Java) or file path (TS) of the referring type
    target: str  # name as written; pass 2 resolves it via imports
    usage: Usage
    line: int


class TypeDecl(_Struct, frozen=True):
    name: str
    fqn: str
    kind: TypeKind
    span: Span
    is_public: bool
    annotations: tuple[str, ...]  # sorted, without `@`: ("RestController", "RequestMapping")
    methods: tuple[Method, ...]  # sorted by (span.start, name)
    nested: tuple[str, ...] = ()  # Java: sorted FQNs of nested types (`p.Outer.Inner`)
    locals: tuple[str, ...] = ()  # Java: sorted simple names of types declared in method bodies


class ParsedFile(_Struct, frozen=True):
    """Pass-1 index of one file (cached by content hash)."""

    path: str
    language: Language
    content_hash: str  # sha256 hex of the file bytes; parse-cache key
    package: str  # Java package, or the TS folder path
    loc: int  # non-blank, non-comment lines
    imports: tuple[Import, ...]  # sorted by (line, target, kind)
    types: tuple[TypeDecl, ...]
    refs: tuple[Ref, ...]  # sorted by (line, usage, target, src)
    exports: tuple[ExportedName, ...] = ()  # TS: sorted by (exported, local)
    parse_errors: int = 0  # tree-sitter ERROR nodes; > 0 lowers finding confidence


class ResolvedRef(_Struct, frozen=True):
    """Pass-2 output: one reference with its resolution (PLAN 3.2, D1).

    `source` / `target` / `candidates` are class-level entity ids (`class:<fqn>`,
    or `class:<fqn>@<path>` when the FQN is declared in more than one file).
    Ambiguous stays ambiguous: `target` is None and `candidates` lists them.
    """

    id: str  # stable: `r-<12 hex>`
    source: str
    target: str | None
    target_text: str  # as written in the source
    kind: ReferenceKind
    status: ReferenceStatus
    file: str
    line: int
    usage: Usage | None = None
    type_only: bool = False
    candidates: tuple[str, ...] = ()  # sorted
    barrel_chain: tuple[str, ...] = ()
    via_barrel: bool = False


# ---------------------------------------------------------------- model/ output


class NodeMetrics(_Struct, frozen=True):
    """Intrinsic size/complexity. Graph metrics (fan-in, PageRank, I) are P2's.

    Complexity counts AST branch points per method (versioned lists, PLAN 3.2):
    `complexity_sum` over all methods, `complexity_max` of the most branchy one.
    Parents sum their children (`complexity_max` takes the maximum).
    """

    loc: int
    types: int
    methods: int
    complexity_sum: int
    complexity_max: int
    files: int = 1


class Node(_Struct, frozen=True):
    id: str
    level: Level
    parent: str | None  # None only for groups
    name: str
    path: str  # file for class nodes, folder for packages/modules, "" for groups
    language: Language | None  # None for mixed nodes
    role: Role
    metrics: NodeMetrics
    collapsed: bool = False  # group shown as one box with a member count (D2)


class Edge(_Struct, frozen=True):
    """Dependency src -> dst at one level, aggregated up from class-level refs.

    A source entity in `src` has a resolved reference to an entity in `dst`
    (PLAN 3.3); both endpoints are on `level`.
    """

    src: str
    dst: str
    level: Level
    weight: int  # number of underlying class-level refs
    kinds: tuple[ReferenceKind, ...]  # sorted, unique
    evidence: tuple[Evidence, ...]  # sorted by (file, span.start, span.end), unique
    source_files: int = 0  # distinct referencing files (PLAN 3.3)
    type_only: bool = False  # every underlying reference is type-only
    reference_ids: tuple[str, ...] = ()  # sorted ResolvedRef ids


class Snapshot(_Struct, frozen=True):
    name: SnapshotName
    sha: str
    committed_at: str  # ISO-8601 commit date from git (data, not wall clock)


class ModelGraph(_Struct, frozen=True, gc=True):
    """Group -> module -> package -> class graph of one snapshot.

    Sorted and unique on construction. Node ids carry their level, so edges of
    all levels share one list.
    """

    snapshot: Snapshot
    nodes: tuple[Node, ...]
    edges: tuple[Edge, ...]

    def __post_init__(self) -> None:
        _check_sorted_unique([n.id for n in self.nodes], "nodes by id")
        _check_sorted_unique([(e.src, e.dst) for e in self.edges], "edges by (src, dst)")


# ------------------------------------------------------------------ git/ output


class Commit(_Struct, frozen=True):
    sha: str
    timestamp: int  # commit time, unix seconds, from git (data, not wall clock)
    author: str  # normalised email
    message: str  # subject line; full body only where needed for intent evidence
    files: tuple[str, ...]  # sorted analysed paths touched, as named at the snapshot
    co_authors: tuple[str, ...] = ()  # sorted `Co-authored-by` emails (AI provenance, D6)
    is_bot: bool = False  # bot author: kept for provenance, excluded from activity


class FileChurn(_Struct, frozen=True):
    """Activity of one file: qualifying commits only (no bot, no bulk commits)."""

    path: str
    commits: int
    lines_added: int
    lines_deleted: int
    authors: int


class Rename(_Struct, frozen=True):
    old_path: str
    new_path: str
    sha: str


class History(_Struct, frozen=True, gc=True):
    """12 months of non-merge history ending at a snapshot (PLAN 3.1).

    Bulk commits (> 50 files) are dropped from `commits` and `churn` but their
    renames are kept; bot commits stay in `commits` (flagged) but not in `churn`.
    """

    since: str  # ISO date: window start, 12 months before the snapshot commit
    until_sha: str
    commits: tuple[Commit, ...]  # sorted by (timestamp, sha)
    churn: tuple[FileChurn, ...]  # sorted by path
    renames: tuple[Rename, ...]  # sorted by (sha, old_path)
    excluded_bulk: int  # commits touching analysed files left out as bulk changes
    excluded_bot: int  # bot commits left out of activity metrics

    def __post_init__(self) -> None:
        _check_sorted_unique([(c.timestamp, c.sha) for c in self.commits], "commits")
        _check_sorted_unique([c.path for c in self.churn], "churn by path")
        _check_sorted_unique([(r.sha, r.old_path) for r in self.renames], "renames")


# ----------------------------------------------------------------------- helpers


def node_id(level: Level, key: str) -> str:
    return f"{level}:{key}"


def _check_sorted_unique(keys: list[SupportsRichComparison], what: str) -> None:
    for prev, cur in pairwise(keys):
        if not prev < cur:  # pyright: ignore[reportOperatorIssue] -- keys of one list share a type
            raise ValueError(f"{what} must be sorted and unique: {prev!r} then {cur!r}")

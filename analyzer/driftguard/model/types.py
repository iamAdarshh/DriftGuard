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
Level = Literal["module", "package", "class"]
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

# How one type refers to another.
RefKind = Literal[
    "import",
    "extends",
    "implements",
    "injects",  # constructor / field DI (Spring, Angular)
    "instantiates",  # `new Foo()`: defer-binding check on injectable types
    "type_ref",  # field, parameter, return, generic or annotation type
]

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


class Import(_Struct, frozen=True):
    target: str  # as written: `de.tum.Foo`, `de.tum.*`, `../shared/foo.service`
    line: int
    is_static: bool = False
    is_wildcard: bool = False  # Java `.*`, TS `import * as ns`
    names: tuple[str, ...] = ()  # TS: sorted local names bound by the import (Java: empty)


class Method(_Struct, frozen=True):
    name: str
    signature: str  # one line, used in LLM evidence packs
    span: Span
    complexity: int  # cyclomatic, counted from the tree-sitter AST
    is_public: bool


class Ref(_Struct, frozen=True):
    """A reference from a type declared in this file to another (unresolved) name."""

    src: str  # FQN (Java) or file path (TS) of the referring type
    target: str  # name as written; model/ resolves it via imports
    kind: RefKind
    line: int


class TypeDecl(_Struct, frozen=True):
    name: str
    fqn: str
    kind: TypeKind
    span: Span
    is_public: bool
    annotations: tuple[str, ...]  # sorted, without `@`: ("RestController", "RequestMapping")
    methods: tuple[Method, ...]  # sorted by (span.start, name)


class ParsedFile(_Struct, frozen=True):
    path: str
    language: Language
    content_hash: str  # sha256 hex of the file bytes; parse-cache key
    package: str  # Java package, or the TS folder path
    loc: int  # non-blank, non-comment lines
    imports: tuple[Import, ...]
    types: tuple[TypeDecl, ...]
    refs: tuple[Ref, ...]
    parse_errors: int = 0  # tree-sitter ERROR nodes; > 0 lowers finding confidence


# ---------------------------------------------------------------- model/ output


class NodeMetrics(_Struct, frozen=True):
    """Intrinsic size/complexity. Graph metrics (fan-in, PageRank, I) are P2's."""

    loc: int
    types: int
    methods: int
    complexity_sum: int
    complexity_max: int


class Node(_Struct, frozen=True):
    id: str
    level: Level
    parent: str | None  # None only for modules
    name: str
    path: str  # file for class nodes, folder for packages/modules
    language: Language | None  # None for mixed modules
    role: Role
    metrics: NodeMetrics


class Edge(_Struct, frozen=True):
    """Dependency src -> dst at one level, aggregated up from class-level refs."""

    src: str
    dst: str
    level: Level
    weight: int  # number of underlying class-level refs
    kinds: tuple[RefKind, ...]  # sorted, unique
    evidence: tuple[Evidence, ...]  # sorted by (file, span.start, span.end)


class Snapshot(_Struct, frozen=True):
    name: SnapshotName
    sha: str
    committed_at: str  # ISO-8601 commit date from git (data, not wall clock)


class ModelGraph(_Struct, frozen=True, gc=True):
    """The 3-level graph of one snapshot. Sorted and unique on construction."""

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
    files: tuple[str, ...]  # sorted paths touched (after rename resolution)
    co_authors: tuple[str, ...] = ()  # sorted `Co-authored-by` trailers (AI proxy)


class FileChurn(_Struct, frozen=True):
    path: str
    commits: int
    lines_added: int
    lines_deleted: int
    authors: int


class CoChange(_Struct, frozen=True):
    """Two files changed together; `a < b`."""

    a: str
    b: str
    count: int

    def __post_init__(self) -> None:
        if not self.a < self.b:
            raise ValueError(f"co-change pair not ordered: {self.a!r}, {self.b!r}")


class Rename(_Struct, frozen=True):
    old_path: str
    new_path: str
    sha: str


class History(_Struct, frozen=True, gc=True):
    """History window ending at `head`. Commits > max-files are already dropped."""

    since: str  # ISO date: start of the commit / co-change window (24 months before head)
    churn_since: str  # ISO date: start of the churn window (12 months before head)
    until_sha: str
    commits: tuple[Commit, ...]  # sorted by (timestamp, sha)
    churn: tuple[FileChurn, ...]  # sorted by path; churn window only
    co_change: tuple[CoChange, ...]  # sorted by (a, b)
    renames: tuple[Rename, ...]  # sorted by (sha, old_path)

    def __post_init__(self) -> None:
        _check_sorted_unique([(c.timestamp, c.sha) for c in self.commits], "commits")
        _check_sorted_unique([c.path for c in self.churn], "churn by path")
        _check_sorted_unique([(c.a, c.b) for c in self.co_change], "co_change")
        _check_sorted_unique([(r.sha, r.old_path) for r in self.renames], "renames")


# ----------------------------------------------------------------------- helpers


def node_id(level: Level, key: str) -> str:
    return f"{level}:{key}"


def _check_sorted_unique(keys: list[SupportsRichComparison], what: str) -> None:
    for prev, cur in pairwise(keys):
        if not prev < cur:  # pyright: ignore[reportOperatorIssue] -- keys of one list share a type
            raise ValueError(f"{what} must be sorted and unique: {prev!r} then {cur!r}")

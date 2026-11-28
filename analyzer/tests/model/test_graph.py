"""The 4-level graph built from parsed files and resolved references (PLAN 3.3)."""

import random

import msgspec

from driftguard.config import ModuleGroup, RepoConfig, Snapshots
from driftguard.model.graph import build_graph
from driftguard.model.modules import build_modules
from driftguard.model.types import (
    Method,
    ModelGraph,
    ParsedFile,
    ReferenceKind,
    ReferenceStatus,
    ResolvedRef,
    Snapshot,
    Span,
    TypeDecl,
)
from driftguard.parse.config import ConfigIndex

SHA = "0" * 40
SNAP = Snapshot(name="head", sha=SHA, committed_at="2026-11-01T00:00:00Z")
REPO = RepoConfig(
    id="demo",
    url="https://example.com/demo",
    role="robustness",
    snapshots=Snapshots(head=SHA),
    languages=("java", "typescript"),
    groups=(
        ModuleGroup(name="backend", paths=("api/**", "db/**")),
        ModuleGroup(name="frontend", paths=("web/**",), collapsed=True),
    ),
)
CONFIGS = ConfigIndex(manifests=("api/pom.xml", "db/pom.xml", "web/pom.xml"))


def _type(fqn: str, branches: tuple[int, ...] = (), nested: tuple[str, ...] = ()) -> TypeDecl:
    return TypeDecl(
        name=fqn.rpartition(".")[2],
        fqn=fqn,
        kind="class",
        span=Span(start=1, end=10),
        is_public=True,
        annotations=(),
        methods=tuple(
            Method(
                name=f"m{i}", signature="", span=Span(start=2, end=3), branches=b, is_public=True
            )
            for i, b in enumerate(branches)
        ),
        nested=nested,
    )


def _java(path: str, package: str, *types: TypeDecl, loc: int = 10) -> ParsedFile:
    return ParsedFile(
        path=path,
        language="java",
        content_hash="0",
        package=package,
        loc=loc,
        imports=(),
        types=types,
        refs=(),
    )


def _ts(path: str, loc: int = 5) -> ParsedFile:
    return ParsedFile(
        path=path,
        language="typescript",
        content_hash="0",
        package=path.rpartition("/")[0],
        loc=loc,
        imports=(),
        types=(),
        refs=(),
    )


FILES = [
    _java("api/src/a/Api.java", "a", _type("a.Api", (3, 1), ("a.Api.Inner",)), loc=20),
    _java("api/src/a/Helper.java", "a", _type("a.Helper", (5,))),
    _java("db/src/d/Repo.java", "d", _type("d.Repo")),
    _java("db/src/d/Two.java", "d", _type("d.First"), _type("d.Second")),  # 2 top-level types
    _ts("web/app/main.ts", loc=7),
    _ts("web/app/util.ts"),
]


def _ref(
    n: int,
    source: str,
    target: str | None,
    file: str,
    line: int,
    *,
    kind: ReferenceKind = "type_ref",
    status: ReferenceStatus = "resolved",
    type_only: bool = False,
) -> ResolvedRef:
    return ResolvedRef(
        id=f"r-{n:012d}",
        source=source,
        target=target,
        target_text="x",
        kind=kind,
        status=status,
        file=file,
        line=line,
        type_only=type_only,
    )


REFS = [
    _ref(1, "class:a.Api", "class:d.Repo", "api/src/a/Api.java", 3, kind="import"),
    _ref(2, "class:a.Api", "class:d.Repo", "api/src/a/Api.java", 9),
    _ref(3, "class:a.Helper", "class:d.First", "api/src/a/Helper.java", 4),
    _ref(4, "class:a.Api", "class:a.Helper", "api/src/a/Api.java", 5),  # same package
    _ref(5, "class:d.Repo", "class:a.Api", "db/src/d/Repo.java", 2, type_only=True),
    _ref(6, "class:web/app/main.ts", "class:web/app/util.ts", "web/app/main.ts", 1),
    _ref(7, "class:web/app/main.ts", None, "web/app/main.ts", 2, status="unresolved"),
    _ref(8, "class:web/app/main.ts", None, "web/app/main.ts", 3, status="ambiguous"),
    _ref(9, "class:a.Api", None, "api/src/a/Api.java", 1, kind="import", status="external"),
]


def _graph(
    files: list[ParsedFile] | None = None, refs: list[ResolvedRef] | None = None
) -> ModelGraph:
    files = files or FILES
    return build_graph(SNAP, files, refs or REFS, build_modules(REPO, files, CONFIGS))


def test_nodes_on_all_four_levels_with_parents() -> None:
    nodes = {n.id: n for n in _graph().nodes}
    assert nodes["class:a.Api"].parent == "package:a"
    assert nodes["package:a"].parent == "module:api"
    assert nodes["module:api"].parent == "group:backend"
    assert nodes["group:backend"].parent is None
    assert nodes["group:frontend"].collapsed
    assert nodes["class:web/app/main.ts"].name == "main.ts"
    assert {n.level for n in nodes.values()} == {"class", "package", "module", "group"}


def test_class_metrics_and_sums_upwards() -> None:
    nodes = {n.id: n for n in _graph().nodes}
    api = nodes["class:a.Api"].metrics
    assert (api.loc, api.types, api.methods, api.complexity_sum, api.complexity_max) == (
        20,
        2,  # Api + Api.Inner
        2,
        4,
        3,
    )
    assert nodes["class:d.First"].metrics.loc == 10  # span of its declaration
    package = nodes["package:a"].metrics
    assert (package.loc, package.methods, package.complexity_max, package.files) == (30, 3, 5, 2)
    backend = nodes["group:backend"].metrics
    assert (backend.loc, backend.files) == (20 + 10 + 10 + 10 + 10, 4)  # Two.java counted once
    assert nodes["group:frontend"].language == "typescript"
    assert nodes["group:backend"].language == "java"


def test_edges_lift_to_every_level_without_self_loops() -> None:
    edges = {(e.src, e.dst): e for e in _graph().edges}
    assert set(edges) == {
        ("class:a.Api", "class:d.Repo"),
        ("class:a.Helper", "class:d.First"),
        ("class:a.Api", "class:a.Helper"),
        ("class:d.Repo", "class:a.Api"),
        ("class:web/app/main.ts", "class:web/app/util.ts"),
        ("package:a", "package:d"),
        ("package:d", "package:a"),
        ("module:api", "module:db"),
        ("module:db", "module:api"),
        # no group arrows: api and db share "backend"; web has no cross-module refs
    }
    module = edges[("module:api", "module:db")]
    assert module.level == "module"
    assert (module.weight, module.source_files) == (3, 2)
    assert module.kinds == ("import", "type_ref")
    assert module.reference_ids == ("r-000000000001", "r-000000000002", "r-000000000003")
    assert [(e.file, e.span.start) for e in module.evidence] == [
        ("api/src/a/Api.java", 3),
        ("api/src/a/Api.java", 9),
        ("api/src/a/Helper.java", 4),
    ]
    assert not module.type_only
    assert edges[("module:db", "module:api")].type_only


def test_only_resolved_references_become_arrows() -> None:
    ids = {r for e in _graph().edges for r in e.reference_ids}
    assert ids.isdisjoint({"r-000000000007", "r-000000000008", "r-000000000009"})


def test_group_level_arrows() -> None:
    refs = [*REFS, _ref(10, "class:web/app/util.ts", "class:a.Api", "web/app/util.ts", 4)]
    edges = {(e.src, e.dst): e for e in _graph(refs=refs).edges}
    group = edges[("group:frontend", "group:backend")]
    assert (group.level, group.weight, group.reference_ids) == ("group", 1, ("r-000000000010",))


def test_sorted_and_independent_of_input_order() -> None:
    graph = _graph()
    assert [n.id for n in graph.nodes] == sorted(n.id for n in graph.nodes)
    files, refs = FILES[:], REFS[:]
    random.Random(3).shuffle(files)
    random.Random(4).shuffle(refs)
    assert msgspec.msgpack.encode(_graph(files, refs)) == msgspec.msgpack.encode(graph)

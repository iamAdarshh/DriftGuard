"""Matching pre_ai nodes to head nodes, renames followed (D6)."""

from driftguard.model.match import match_snapshots
from driftguard.model.types import ModelGraph, Node, NodeMetrics, Snapshot

METRICS = NodeMetrics(loc=1, types=1, methods=0, complexity_sum=0, complexity_max=0)


def _node(nid: str, parent: str | None, path: str = "", name: str = "") -> Node:
    level = nid.split(":", 1)[0]
    return Node(
        id=nid,
        level=level,  # pyright: ignore[reportArgumentType] -- ids carry valid levels
        parent=parent,
        name=name or nid.rsplit(".", 1)[-1],
        path=path,
        language=None,
        role="other",
        metrics=METRICS,
    )


def _graph(sha: str, nodes: list[Node]) -> ModelGraph:
    return ModelGraph(
        snapshot=Snapshot(name="head", sha=sha, committed_at="2026-01-01T00:00:00Z"),
        nodes=tuple(sorted(nodes, key=lambda n: n.id)),
        edges=(),
    )


OLD = _graph(
    "a" * 40,
    [
        _node("group:core", None),
        _node("module:core", "group:core", "core"),
        _node("package:p.old", "module:core", "core/p/old"),
        _node("class:p.old.Kept", "package:p.old", "core/p/old/Kept.java"),
        _node("class:p.old.Moved", "package:p.old", "core/p/old/Moved.java"),  # package move
        _node("class:p.old.Renamed", "package:p.old", "core/p/old/Renamed.java", "Renamed"),
        _node("class:p.old.Gone", "package:p.old", "core/p/old/Gone.java"),
        _node("class:p.old.Twin", "package:p.old", "core/p/old/Twin.java"),  # 2 classes, no name
        _node("class:web/a.ts", "package:p.old", "web/a.ts", "a.ts"),
    ],
)
NEW = _graph(
    "b" * 40,
    [
        _node("group:core", None),
        _node("module:core", "group:core", "core"),
        _node("package:p.new", "module:core", "core/p/new"),
        _node("class:p.old.Kept", "package:p.new", "core/p/old/Kept.java"),
        _node("class:p.new.Moved", "package:p.new", "core/p/new/Moved.java"),
        _node("class:p.new.Better", "package:p.new", "core/p/new/Better.java", "Better"),
        _node("class:p.new.TwinA", "package:p.new", "core/p/new/Twin.java", "TwinA"),
        _node("class:p.new.TwinB", "package:p.new", "core/p/new/Twin.java", "TwinB"),
        _node("class:web/b.ts", "package:p.new", "web/b.ts", "b.ts"),
        _node("class:p.new.Fresh", "package:p.new", "core/p/new/Fresh.java"),
    ],
)
RENAMES = {
    "core/p/old/Moved.java": "core/p/new/Moved.java",
    "core/p/old/Renamed.java": "core/p/new/Better.java",
    "core/p/old/Twin.java": "core/p/new/Twin.java",
    "web/a.ts": "web/b.ts",
}


def test_classes_follow_renames_and_never_guess() -> None:
    m = match_snapshots(OLD, NEW, RENAMES)
    assert m.nodes["class:p.old.Kept"] == "class:p.old.Kept"  # same id
    assert m.nodes["class:p.old.Moved"] == "class:p.new.Moved"  # same name, moved file
    assert m.nodes["class:p.old.Renamed"] == "class:p.new.Better"  # the file's only class
    assert m.nodes["class:web/a.ts"] == "class:web/b.ts"  # a TS file is its class
    assert "class:p.old.Twin" not in m.nodes  # two candidates, neither named Twin
    assert "class:p.old.Gone" in m.removed


def test_parents_by_id_or_by_where_their_children_went() -> None:
    m = match_snapshots(OLD, NEW, RENAMES)
    assert m.nodes["package:p.old"] == "package:p.new"  # its classes moved there
    assert m.nodes["module:core"] == "module:core"
    assert m.nodes["group:core"] == "group:core"


def test_files_added_removed_and_sorted() -> None:
    m = match_snapshots(OLD, NEW, RENAMES)
    assert m.renamed == RENAMES
    assert m.files["core/p/old/Kept.java"] == "core/p/old/Kept.java"
    assert "core/p/old/Gone.java" not in m.files
    assert "class:p.new.Fresh" in m.added
    assert "class:p.new.TwinA" in m.added
    assert list(m.nodes) == sorted(m.nodes)
    assert (m.old_sha, m.new_sha) == ("a" * 40, "b" * 40)

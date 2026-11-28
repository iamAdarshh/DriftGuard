"""Seeded-free, integer overview layout (PLAN 3.4): deterministic, arrows point down."""

import random

import msgspec

from driftguard.model.layout import CELL_H, MAX_PER_ROW, compute_layout
from driftguard.model.types import Edge, ModelGraph, Node, NodeMetrics, Snapshot

SNAP = Snapshot(name="head", sha="0" * 40, committed_at="2026-11-01T00:00:00Z")
METRICS = NodeMetrics(loc=1, types=0, methods=0, complexity_sum=0, complexity_max=0)


def _node(nid: str, parent: str | None = None, *, collapsed: bool = False) -> Node:
    level = nid.split(":", 1)[0]
    return Node(
        id=nid,
        level=level,  # pyright: ignore[reportArgumentType] -- ids carry valid levels
        parent=parent,
        name=nid,
        path="",
        language=None,
        role="other",
        metrics=METRICS,
        collapsed=collapsed,
    )


def _edge(src: str, dst: str, files: int = 1) -> Edge:
    level = src.split(":", 1)[0]
    return Edge(
        src=src,
        dst=dst,
        level=level,  # pyright: ignore[reportArgumentType] -- ids carry valid levels
        weight=files,
        kinds=("import",),
        evidence=(),
        source_files=files,
    )


def _graph(nodes: list[Node], edges: list[Edge]) -> ModelGraph:
    return ModelGraph(
        snapshot=SNAP,
        nodes=tuple(sorted(nodes, key=lambda n: n.id)),
        edges=tuple(sorted(edges, key=lambda e: (e.src, e.dst))),
    )


# ui -> api -> core; api <-> db is an even cycle; svc -> core mostly, core -> svc
# a little; tools is isolated; nodes is collapsed
NODES = [
    _node("group:ui"),
    _node("group:api"),
    _node("group:core"),
    _node("group:db"),
    _node("group:tools"),
    _node("group:svc"),
    _node("group:nodes", collapsed=True),
    _node("module:ui/a", "group:ui"),
    _node("module:ui/b", "group:ui"),
    _node("module:ui/c", "group:ui"),
    _node("module:api", "group:api"),
    _node("module:core", "group:core"),
    _node("module:db", "group:db"),
    _node("module:tools", "group:tools"),
    _node("module:svc", "group:svc"),
    _node("module:nodes/x", "group:nodes"),
    _node("module:nodes/y", "group:nodes"),
]
EDGES = [
    _edge("group:ui", "group:api"),
    _edge("group:api", "group:core"),
    _edge("group:api", "group:db"),
    _edge("group:db", "group:api"),
    _edge("group:nodes", "group:core"),
    _edge("group:svc", "group:core", files=9),
    _edge("group:core", "group:svc", files=2),
    _edge("module:ui/a", "module:ui/b"),  # inside ui: a above b
    _edge("module:ui/b", "module:ui/c"),
    _edge("module:ui/a", "module:api"),
    _edge("module:api", "module:core"),
]


def test_dependents_sit_above_their_dependencies() -> None:
    pos = compute_layout(_graph(NODES, EDGES))
    assert pos["group:ui"].y < pos["group:api"].y < pos["group:core"].y
    assert pos["group:ui"].y < pos["group:db"].y  # an even cycle: one side is kept
    assert pos["group:svc"].y < pos["group:core"].y  # the stronger direction decides
    assert pos["module:ui/a"].y < pos["module:ui/b"].y < pos["module:ui/c"].y
    assert pos["module:ui/b"].y - pos["module:ui/a"].y == CELL_H


def test_groups_are_centred_on_their_modules_and_collapsed_ones_stack() -> None:
    pos = compute_layout(_graph(NODES, EDGES))
    ui = [pos[f"module:ui/{m}"] for m in "abc"]
    assert pos["group:ui"].y == (ui[0].y + ui[-1].y) // 2
    assert pos["module:nodes/x"] == pos["module:nodes/y"] == pos["group:nodes"]
    assert set(pos) == {n.id for n in NODES}  # groups and modules only
    assert list(pos) == sorted(pos)


def test_unconnected_parts_sit_side_by_side() -> None:
    # client and server never reference each other: separate columns, not mixed rows
    nodes = [_node(g) for g in ("group:c1", "group:c2", "group:s1", "group:s2")]
    edges = [_edge("group:c1", "group:c2"), _edge("group:s1", "group:s2")]
    pos = compute_layout(_graph(nodes, edges))
    assert max(pos["group:c1"].x, pos["group:c2"].x) < min(pos["group:s1"].x, pos["group:s2"].x)
    assert pos["group:c1"].y < pos["group:c2"].y
    assert pos["group:s1"].y < pos["group:s2"].y


def test_wide_layers_wrap() -> None:
    groups = [_node("group:hub"), *(_node(f"group:g{i:02d}") for i in range(MAX_PER_ROW + 2))]
    edges = [_edge("group:hub", f"group:g{i:02d}") for i in range(MAX_PER_ROW + 2)]
    pos = compute_layout(_graph(groups, edges))
    assert len({p.y for p in pos.values()}) == 3  # hub, then 8 dependencies on 2 rows


def test_identical_for_any_input_order() -> None:
    expected = msgspec.json.encode(compute_layout(_graph(NODES, EDGES)))
    for seed in range(5):
        nodes, edges = NODES[:], EDGES[:]
        random.Random(seed).shuffle(nodes)
        random.Random(seed).shuffle(edges)
        assert msgspec.json.encode(compute_layout(_graph(nodes, edges))) == expected

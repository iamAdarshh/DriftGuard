"""Precomputed overview layout for groups and modules (PLAN 3.4, DESIGN, D2).

The viewer draws groups as Cytoscape compound nodes around their modules, so
modules get absolute positions and a group sits at the centre of its modules.

A layered layout in integer coordinates, so results are byte-identical on every
machine (no floats, no random seed):
1. **Parts:** weakly connected parts of the graph are laid out separately and
   placed side by side (largest first), so unrelated halves such as Artemis's
   client and server never interleave.
2. **Direction:** cycles are broken for layering only (the arrows stay) with the
   weighted Eades-Lin-Smyth heuristic: arrows against a node order that keeps the
   most distinct source files pointing forward are ignored. Each node then sits
   one layer below its lowest dependent (longest path), so dependents are above
   what they depend on and most arrows point down.
3. **Order:** within a layer, by id, then a few barycenter sweeps over the
   neighbours (exact fractions; ties keep the previous order).
4. Layers wider than `MAX_PER_ROW` wrap onto extra rows.

Groups are laid out on the group graph; the modules of each group on the arrows
between them, inside the group's box. Collapsed groups (D2) stack their modules
on the group centre.
"""

from fractions import Fraction
from typing import TYPE_CHECKING

import msgspec

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence

    from driftguard.model.types import ModelGraph

LAYOUT_VERSION = "layered-2"
CELL_W = 240  # module cell, px
CELL_H = 120
GROUP_GAP_X = 120  # between group boxes in a row
GROUP_GAP_Y = 160  # between rows
PART_GAP_X = 480  # between unconnected parts
MAX_PER_ROW = 6
SWEEPS = 4

type WeightedEdge = tuple[str, str, int]  # (src, dst, distinct source files)
type Cells = dict[str, tuple[int, int]]  # node -> (column, row)


class Position(msgspec.Struct, frozen=True):
    x: int
    y: int


def compute_layout(graph: ModelGraph) -> dict[str, Position]:
    """Positions of every group and module node, keyed and sorted by id."""
    groups = sorted(n.id for n in graph.nodes if n.level == "group")
    collapsed = {n.id for n in graph.nodes if n.level == "group" and n.collapsed}
    modules_of: dict[str, list[str]] = {g: [] for g in groups}
    for n in graph.nodes:
        if n.level == "module" and n.parent in modules_of:
            modules_of[n.parent].append(n.id)
    group_of = {m: g for g, ms in modules_of.items() for m in ms}
    group_edges: list[WeightedEdge] = []
    inner_edges: dict[str, list[WeightedEdge]] = {g: [] for g in groups}
    for e in graph.edges:
        if e.level == "group":
            group_edges.append((e.src, e.dst, e.source_files))
        elif e.level == "module" and group_of.get(e.src) == group_of.get(e.dst) is not None:
            inner_edges[group_of[e.src]].append((e.src, e.dst, e.source_files))

    # Each group's modules on a local grid; the group box is that grid's size.
    local: dict[str, Cells] = {}
    size: dict[str, tuple[int, int]] = {}
    for g in groups:
        if g in collapsed:
            local[g] = dict.fromkeys(modules_of[g], (0, 0))
        else:
            local[g] = _grid(modules_of[g], inner_edges[g])
        n_cols = 1 + max((c for c, _ in local[g].values()), default=0)
        n_rows = 1 + max((r for _, r in local[g].values()), default=0)
        size[g] = (n_cols * CELL_W, n_rows * CELL_H)

    positions: dict[str, Position] = {}
    left = 0
    for part in _parts(groups, group_edges):
        corners, width = _place_boxes(_grid(part, group_edges), size)
        for g, (x0, y0) in corners.items():
            x = x0 + left
            w, h = size[g]
            positions[g] = Position(x=x + w // 2, y=y0 + h // 2)
            for m, (c, r) in local[g].items():
                if g in collapsed:
                    positions[m] = positions[g]
                else:
                    positions[m] = Position(
                        x=x + c * CELL_W + CELL_W // 2, y=y0 + r * CELL_H + CELL_H // 2
                    )
        left += width + PART_GAP_X
    return dict(sorted(positions.items()))


# ------------------------------------------------------------------ internals


def _place_boxes(
    cells: Cells, size: dict[str, tuple[int, int]]
) -> tuple[dict[str, tuple[int, int]], int]:
    """Top-left corner of each box (rows centred in the part) and the part width."""
    rows: dict[int, list[str]] = {}
    for g, (_, row) in sorted(cells.items(), key=lambda item: (item[1][1], item[1][0])):
        rows.setdefault(row, []).append(g)
    widths = {
        row: sum(size[g][0] for g in gs) + GROUP_GAP_X * (len(gs) - 1) for row, gs in rows.items()
    }
    width = max(widths.values(), default=0)
    corners: dict[str, tuple[int, int]] = {}
    y = 0
    for row in sorted(rows):
        height = max(size[g][1] for g in rows[row])
        x = (width - widths[row]) // 2
        for g in rows[row]:
            w, h = size[g]
            corners[g] = (x, y + (height - h) // 2)
            x += w + GROUP_GAP_X
        y += height + GROUP_GAP_Y
    return corners, width


def _parts(nodes: Sequence[str], edges: Iterable[WeightedEdge]) -> list[list[str]]:
    """Weakly connected parts, largest first, then by smallest id."""
    root = {n: n for n in nodes}

    def find(n: str) -> str:
        while root[n] != n:
            root[n] = root[root[n]]
            n = root[n]
        return n

    for s, d, _ in edges:
        if s in root and d in root:
            a, b = find(s), find(d)
            if a != b:
                root[max(a, b)] = min(a, b)
    parts: dict[str, list[str]] = {}
    for n in sorted(nodes):
        parts.setdefault(find(n), []).append(n)
    return sorted(parts.values(), key=lambda p: (-len(p), p[0]))


def _grid(nodes: Sequence[str], edges: Iterable[WeightedEdge]) -> Cells:
    """(column, row) per node: layered, ordered, wrapped."""
    present = sorted(set(nodes))
    members_set = set(present)
    weight: dict[tuple[str, str], int] = {}
    for s, d, w in edges:
        if s != d and s in members_set and d in members_set:
            weight[(s, d)] = w
    rank = {n: i for i, n in enumerate(_eades_order(present, weight))}
    succ: dict[str, list[str]] = {n: [] for n in present}
    for s, d in sorted(weight):
        if rank[s] < rank[d]:  # arrows against the order are ignored for layering
            succ[s].append(d)
    layer = dict.fromkeys(present, 0)
    for n in sorted(present, key=rank.__getitem__):  # a topological order of `succ`
        for d in succ[n]:
            layer[d] = max(layer[d], layer[n] + 1)

    by_layer: dict[int, list[str]] = {}
    for n in present:
        by_layer.setdefault(layer[n], []).append(n)
    neighbours: dict[str, set[str]] = {n: set() for n in present}
    for s, ds in succ.items():
        for d in ds:
            neighbours[s].add(d)
            neighbours[d].add(s)
    order = {n: i for members in by_layer.values() for i, n in enumerate(members)}
    layers = sorted(by_layer)
    for sweep in range(SWEEPS):
        for lay in layers if sweep % 2 == 0 else reversed(layers):
            members = by_layer[lay]
            members.sort(key=lambda n: (_barycenter(n, neighbours, order), order[n], n))
            order.update((n, i) for i, n in enumerate(members))

    cells: Cells = {}
    row = 0
    for lay in layers:
        members = by_layer[lay]
        for start in range(0, len(members), MAX_PER_ROW):
            for col, n in enumerate(members[start : start + MAX_PER_ROW]):
                cells[n] = (col, row)
            row += 1
    return cells


def _eades_order(nodes: Sequence[str], weight: dict[tuple[str, str], int]) -> list[str]:
    """Weighted Eades-Lin-Smyth: sinks to the end, sources to the front, otherwise
    the node with the largest (outgoing - incoming) weight next; ties by id."""
    out_w = dict.fromkeys(nodes, 0)
    in_w = dict.fromkeys(nodes, 0)
    succ: dict[str, set[str]] = {n: set() for n in nodes}
    pred: dict[str, set[str]] = {n: set() for n in nodes}
    for (s, d), w in weight.items():
        out_w[s] += w
        in_w[d] += w
        succ[s].add(d)
        pred[d].add(s)
    remaining = set(nodes)
    front: list[str] = []
    back: list[str] = []

    def remove(n: str) -> None:
        remaining.discard(n)
        for d in succ[n]:
            in_w[d] -= weight[(n, d)]
            pred[d].discard(n)
        for s in pred[n]:
            out_w[s] -= weight[(s, n)]
            succ[s].discard(n)

    while remaining:
        if sinks := sorted(n for n in remaining if not succ[n]):
            back.extend(sinks)
            for n in sinks:
                remove(n)
        elif sources := sorted(n for n in remaining if not pred[n]):
            front.extend(sources)
            for n in sources:
                remove(n)
        else:
            best = min(remaining, key=lambda n: (in_w[n] - out_w[n], n))
            front.append(best)
            remove(best)
    return front + back[::-1]


def _barycenter(n: str, neighbours: dict[str, set[str]], order: dict[str, int]) -> Fraction:
    near = neighbours[n]
    if not near:
        return Fraction(order[n])
    return Fraction(sum(order[m] for m in near), len(near))

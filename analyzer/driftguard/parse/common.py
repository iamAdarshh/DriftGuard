"""Helpers shared by the language extractors."""

import re
from bisect import bisect_left
from typing import TYPE_CHECKING

from driftguard.model.types import Span

if TYPE_CHECKING:
    from collections.abc import Callable, Sequence

    import tree_sitter as ts

WS = re.compile(r"\s+")
MAX_SIGNATURE = 200


def text(node: ts.Node) -> str:
    return node.text.decode("utf-8", "replace") if node.text is not None else ""


def line(node: ts.Node) -> int:
    return node.start_point.row + 1


def span(node: ts.Node) -> Span:
    return Span(start=node.start_point.row + 1, end=node.end_point.row + 1)


def loc(source: bytes, comments: Sequence[ts.Node]) -> int:
    """Non-blank lines that are not only comment."""
    lines = source.split(b"\n")
    code = {i for i, raw in enumerate(lines) if raw.strip()}
    for c in comments:
        first, last = c.start_point.row, c.end_point.row
        for row in range(first, last + 1):
            raw = lines[row]
            before = raw[: c.start_point.column] if row == first else b""
            after = raw[c.end_point.column :] if row == last else b""
            if not before.strip() and not after.strip():
                code.discard(row)
    return len(code)


def one_line(raw: bytes) -> str:
    """Collapse whitespace, drop a trailing `;`, cap the length."""
    collapsed = WS.sub(" ", raw.decode("utf-8", "replace")).strip().rstrip(";").strip()
    return collapsed[:MAX_SIGNATURE]


def own_branches(
    methods: Sequence[ts.Node],
    branches: Sequence[ts.Node],
    counts: Callable[[ts.Node], bool] = lambda _: True,
) -> list[int]:
    """Decision points per method, excluding those of directly nested methods.

    `methods` must be sorted by `(start_byte, -end_byte)`. A method nested inside
    another (anonymous class, named local function) counts its own branches;
    the enclosing method loses them. Cyclomatic complexity = 1 + result.
    """
    starts = sorted(b.start_byte for b in branches if counts(b))
    total = [bisect_left(starts, m.end_byte) - bisect_left(starts, m.start_byte) for m in methods]
    own = total.copy()
    stack: list[int] = []
    for i, node in enumerate(methods):
        while stack and methods[stack[-1]].end_byte <= node.start_byte:
            stack.pop()
        if stack:
            own[stack[-1]] -= total[i]
        stack.append(i)
    return own

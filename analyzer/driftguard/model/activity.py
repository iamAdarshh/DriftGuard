"""Change activity per graph node (PLAN 3.1, D8): distinct commits and authors.

Qualifying commits only: non-merge, inside the 12-month window, not bot-authored
and not bulk (bulk commits never reach `History.commits`). A commit touching a
file counts for every class declared in it and, once, for each ancestor node,
so a parent's count is a distinct count, not a sum of its children.
"""

from typing import TYPE_CHECKING

import msgspec

if TYPE_CHECKING:
    from driftguard.model.types import History, ModelGraph


class Activity(msgspec.Struct, frozen=True):
    commits: int = 0
    authors: int = 0


def node_activity(graph: ModelGraph, history: History) -> dict[str, Activity]:
    """Activity of every node, keyed and sorted by node id (zero when untouched)."""
    parent = {n.id: n.parent for n in graph.nodes}
    classes_in: dict[str, list[str]] = {}
    for n in graph.nodes:
        if n.level == "class":
            classes_in.setdefault(n.path, []).append(n.id)

    commits: dict[str, set[int]] = {}
    authors: dict[str, set[str]] = {}
    for i, commit in enumerate(history.commits):
        if commit.is_bot:
            continue
        touched: set[str] = set()
        for path in commit.files:
            for cid in classes_in.get(path, ()):
                node: str | None = cid
                while node is not None and node not in touched:
                    touched.add(node)
                    node = parent.get(node)
        for node in touched:
            commits.setdefault(node, set()).add(i)
            authors.setdefault(node, set()).add(commit.author)
    return {
        n.id: Activity(commits=len(commits.get(n.id, ())), authors=len(authors.get(n.id, ())))
        for n in graph.nodes
    }

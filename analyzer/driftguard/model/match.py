"""Match the nodes of two snapshots (D6 bonus: `pre_ai` vs `head`, renames followed).

The drift comparison (Iva) needs to know which `pre_ai` node *is* which `head`
node, even when files moved. Matching is deterministic and never guesses
between candidates:

1. **Files:** same path, or git's rename detection between the two trees
   (`git.repo.renamed_paths`).
2. **Classes:** the same id still exists; otherwise the class with the same name
   in the old file's new location; otherwise, when both files declare exactly
   one class, that class. Anything else stays unmatched.
3. **Packages, modules, groups** (bottom-up): the same id still exists; otherwise
   the parent most of its matched children now live in (ties: smallest id).

Unmatched old nodes are `removed`, new nodes nothing maps to are `added`.
"""

from collections import Counter
from typing import TYPE_CHECKING

import msgspec

if TYPE_CHECKING:
    from collections.abc import Mapping

    from driftguard.model.types import Level, ModelGraph, Node

PARENT_LEVELS: tuple[Level, ...] = ("package", "module", "group")


class SnapshotMatch(msgspec.Struct, frozen=True, kw_only=True):
    old_sha: str
    new_sha: str
    files: dict[str, str]  # old path -> new path, analysed in both (sorted)
    renamed: dict[str, str]  # the subset whose path changed (sorted)
    nodes: dict[str, str]  # old node id -> new node id, every level (sorted)
    added: tuple[str, ...]  # new node ids without an old counterpart (sorted)
    removed: tuple[str, ...]  # old node ids without a new counterpart (sorted)


def match_snapshots(old: ModelGraph, new: ModelGraph, renames: Mapping[str, str]) -> SnapshotMatch:
    """`renames`: old -> new paths from `renamed_paths` (old snapshot -> new snapshot)."""
    new_ids = {n.id for n in new.nodes}
    old_paths = {n.path for n in old.nodes if n.level == "class"}
    new_paths = {n.path for n in new.nodes if n.level == "class"}
    files: dict[str, str] = {}
    for path in sorted(old_paths):
        target = renames.get(path, path)
        if target in new_paths:
            files[path] = target

    nodes = _match_classes(old, new, files, new_ids)
    new_parent = {n.id: n.parent for n in new.nodes}
    for level in PARENT_LEVELS:
        nodes |= _match_parents(old, level, nodes, new_ids, new_parent)

    matched = set(nodes.values())
    return SnapshotMatch(
        old_sha=old.snapshot.sha,
        new_sha=new.snapshot.sha,
        files=files,
        renamed={a: b for a, b in files.items() if a != b},
        nodes=dict(sorted(nodes.items())),
        added=tuple(sorted(new_ids - matched)),
        removed=tuple(sorted(n.id for n in old.nodes if n.id not in nodes)),
    )


def _match_classes(
    old: ModelGraph, new: ModelGraph, files: Mapping[str, str], new_ids: set[str]
) -> dict[str, str]:
    in_new_file: dict[str, list[Node]] = {}
    for n in new.nodes:
        if n.level == "class":
            in_new_file.setdefault(n.path, []).append(n)
    in_old_file = Counter(n.path for n in old.nodes if n.level == "class")
    nodes: dict[str, str] = {}
    for n in old.nodes:
        if n.level != "class":
            continue
        if n.id in new_ids:
            nodes[n.id] = n.id
            continue
        target = files.get(n.path)
        if target is None:
            continue
        candidates = in_new_file.get(target, [])
        same_name = [c for c in candidates if c.name == n.name]
        if len(same_name) == 1:
            nodes[n.id] = same_name[0].id
        elif len(candidates) == 1 and in_old_file[n.path] == 1:
            nodes[n.id] = candidates[0].id  # the file's only class, renamed with it
    return nodes


def _match_parents(
    old: ModelGraph,
    level: Level,
    matched: Mapping[str, str],
    new_ids: set[str],
    new_parent: Mapping[str, str | None],
) -> dict[str, str]:
    votes: dict[str, Counter[str]] = {}
    for n in old.nodes:
        if n.parent is not None and n.id in matched:
            target_parent = new_parent.get(matched[n.id])
            if target_parent is not None:
                votes.setdefault(n.parent, Counter())[target_parent] += 1
    nodes: dict[str, str] = {}
    for n in old.nodes:
        if n.level != level:
            continue
        if n.id in new_ids:
            nodes[n.id] = n.id
        elif n.id in votes:
            tally = votes[n.id]
            nodes[n.id] = min(tally, key=lambda pid: (-tally[pid], pid))
    return nodes

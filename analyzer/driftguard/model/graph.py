"""The 4-level graph: group -> module -> package -> class (stage 3, PLAN 3.3).

- **Class nodes** are the resolver's entities: one per top-level Java type
  (`class:<fqn>`, `@<path>` when the FQN is declared twice) and one per TS/Vue
  file (`class:<path>`). Their metrics come from the pass-1 index.
- **Package, module and group nodes** come from the `ModuleMap`; their metrics
  are the sums of their children.
- **Edges:** every resolved reference becomes one class-level arrow and is
  lifted to each level above. An arrow is kept on a level only when its two ends
  differ there (no self-loops). Each arrow keeps the number of references, the
  distinct referencing files, the kinds, whether all of it is type-only, and the
  reference ids plus file/line evidence behind it.

Ambiguous, unresolved and external references never become arrows (D1).
Output is sorted, so the graph is independent of input order.
"""

import posixpath
from collections import Counter
from typing import TYPE_CHECKING

from driftguard.model.types import Edge, Evidence, ModelGraph, Node, NodeMetrics, Span
from driftguard.parse.resolve.common import class_entity_id

if TYPE_CHECKING:
    from collections.abc import Iterable, Mapping, Sequence

    from driftguard.model.modules import ModuleMap
    from driftguard.model.types import (
        Language,
        Level,
        ParsedFile,
        ReferenceKind,
        ResolvedRef,
        Role,
        Snapshot,
        TypeDecl,
    )

LEVELS: tuple[Level, ...] = ("class", "package", "module", "group")


def build_graph(
    snapshot: Snapshot,
    files: Sequence[ParsedFile],
    refs: Iterable[ResolvedRef],
    modules: ModuleMap,
    roles: Mapping[str, Role] | None = None,
) -> ModelGraph:
    """`roles` maps class node ids to layer roles (default "other")."""
    classes = _class_nodes(files, modules, roles or {})
    nodes = _with_parents(classes, modules)
    parent = {n.id: n.parent for n in nodes}
    edges = _edges(refs, {c.id for c in classes}, parent)
    return ModelGraph(
        snapshot=snapshot,
        nodes=tuple(sorted(nodes, key=lambda n: n.id)),
        edges=edges,
    )


# ---------------------------------------------------------------------- nodes


def _class_nodes(
    files: Sequence[ParsedFile], modules: ModuleMap, roles: Mapping[str, Role]
) -> list[Node]:
    declared = Counter(d.fqn for f in files if f.language == "java" for d in f.types)
    nodes: list[Node] = []
    for f in sorted(files, key=lambda f: f.path):
        package = modules.package_of[f.path]
        if f.language == "java":
            for i, decl in enumerate(f.types):
                eid = class_entity_id(decl.fqn, f.path, declared[decl.fqn] > 1)
                # several top-level types in one file: each gets its declaration's
                # lines, and the file is counted once (on the first)
                loc = f.loc if len(f.types) == 1 else decl.span.end - decl.span.start + 1
                metrics = _metrics(loc, [decl], files=int(i == 0))
                nodes.append(_class(eid, package, decl.name, f, metrics, roles))
        else:
            eid = class_entity_id(f.path, f.path, duplicated=False)
            name = posixpath.basename(f.path)
            nodes.append(_class(eid, package, name, f, _metrics(f.loc, f.types), roles))
    return nodes


def _class(
    eid: str,
    package: str,
    name: str,
    f: ParsedFile,
    metrics: NodeMetrics,
    roles: Mapping[str, Role],
) -> Node:
    return Node(
        id=eid,
        level="class",
        parent=package,
        name=name,
        path=f.path,
        language=f.language,
        role=roles.get(eid, "other"),
        metrics=metrics,
    )


def _metrics(loc: int, types: Sequence[TypeDecl], files: int = 1) -> NodeMetrics:
    branches = [m.branches for t in types for m in t.methods]
    return NodeMetrics(
        loc=loc,
        types=sum(1 + len(t.nested) for t in types),
        methods=len(branches),
        complexity_sum=sum(branches),
        complexity_max=max(branches, default=0),
        files=files,
    )


def _with_parents(classes: list[Node], modules: ModuleMap) -> list[Node]:
    """Packages, modules and groups above the class nodes, metrics summed upwards."""
    children: dict[str, list[Node]] = {}
    for c in classes:
        children.setdefault(c.parent or "", []).append(c)

    def parent_node(
        nid: str, level: Level, parent: str | None, name: str, path: str, collapsed: bool = False
    ) -> Node:
        kids = children.get(nid, [])
        return Node(
            id=nid,
            level=level,
            parent=parent,
            name=name,
            path=path,
            language=_common_language(k.language for k in kids),
            role="other",
            metrics=_sum_metrics(k.metrics for k in kids),
            collapsed=collapsed,
        )

    nodes = list(classes)
    for p in modules.packages:
        node = parent_node(p.id, "package", p.module, p.name, p.path)
        children.setdefault(p.module, []).append(node)
        nodes.append(node)
    for m in modules.modules:
        node = parent_node(m.id, "module", m.group, m.name, m.path)
        children.setdefault(m.group, []).append(node)
        nodes.append(node)
    nodes += [parent_node(g.id, "group", None, g.name, "", g.collapsed) for g in modules.groups]
    return nodes


def _common_language(languages: Iterable[Language | None]) -> Language | None:
    found = set(languages)
    return found.pop() if len(found) == 1 else None


def _sum_metrics(items: Iterable[NodeMetrics]) -> NodeMetrics:
    loc = types = methods = total = top = files = 0
    for m in items:
        loc += m.loc
        types += m.types
        methods += m.methods
        total += m.complexity_sum
        top = max(top, m.complexity_max)
        files += m.files
    return NodeMetrics(
        loc=loc,
        types=types,
        methods=methods,
        complexity_sum=total,
        complexity_max=top,
        files=files,
    )


# ---------------------------------------------------------------------- edges


class _Acc:
    __slots__ = ("evidence", "files", "kinds", "refs", "type_only")

    def __init__(self) -> None:
        self.refs: list[str] = []
        self.files: set[str] = set()
        self.kinds: set[ReferenceKind] = set()
        self.evidence: set[Evidence] = set()
        self.type_only = True


def _edges(
    refs: Iterable[ResolvedRef], classes: set[str], parent: Mapping[str, str | None]
) -> tuple[Edge, ...]:
    chain = _chains(classes, parent)
    acc: dict[tuple[str, str, Level], _Acc] = {}
    evidence_of: dict[tuple[str, int], Evidence] = {}  # shared between the levels
    for ref in refs:
        if ref.status != "resolved" or ref.target is None:
            continue
        src, dst = chain.get(ref.source), chain.get(ref.target)
        if src is None or dst is None:
            continue  # not an analysed entity (cannot happen for resolver output)
        key = (ref.file, ref.line)
        ev = evidence_of.get(key)
        if ev is None:
            ev = evidence_of[key] = Evidence(file=ref.file, span=Span(start=ref.line, end=ref.line))
        for level, s, d in zip(LEVELS, src, dst, strict=True):
            if s == d:
                break  # same node here means same node on every level above
            a = acc.get((s, d, level))
            if a is None:
                a = acc[(s, d, level)] = _Acc()
            a.refs.append(ref.id)
            a.files.add(ref.file)
            a.kinds.add(ref.kind)
            a.evidence.add(ev)
            a.type_only = a.type_only and ref.type_only
    return tuple(
        Edge(
            src=s,
            dst=d,
            level=level,
            weight=len(a.refs),
            kinds=tuple(sorted(a.kinds)),
            evidence=tuple(sorted(a.evidence, key=lambda e: (e.file, e.span.start, e.span.end))),
            source_files=len(a.files),
            type_only=a.type_only,
            reference_ids=tuple(sorted(a.refs)),
        )
        for (s, d, level), a in sorted(acc.items(), key=lambda item: item[0][:2])
    )


def _chains(classes: set[str], parent: Mapping[str, str | None]) -> dict[str, tuple[str, ...]]:
    """Class id -> (class, package, module, group) ids."""
    chains: dict[str, tuple[str, ...]] = {}
    for cid in classes:
        ids = [cid]
        while (up := parent.get(ids[-1])) is not None:
            ids.append(up)
        chains[cid] = tuple(ids)
    return chains

"""Stage 7: `analysis.json` + `references.json` (the contract in schema.py).

Converts the internal msgspec model into the pydantic contract (validated once,
at this boundary) and writes both files with orjson, sorted keys, 2-space
indent. `analysis_hash` is the determinism hash: the canonical bytes with the
`HASH_EXCLUDED` paths removed.
"""

import hashlib
from typing import TYPE_CHECKING, cast

import orjson

from driftguard import schema

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence
    from pathlib import Path

    from driftguard.model.activity import Activity
    from driftguard.model.layout import Position
    from driftguard.model.modules import ModuleMap
    from driftguard.model.types import ModelGraph, ResolvedRef
    from driftguard.parse.resolve.common import Coverage

ANALYSIS_FILE = "analysis.json"
REFERENCES_FILE = "references.json"
_JSON_OPTIONS = orjson.OPT_SORT_KEYS | orjson.OPT_INDENT_2


def to_analysis(
    *,
    generated_at: str,
    meta: schema.Meta,
    graph: ModelGraph,
    modules: ModuleMap,
    coverage: Mapping[str, Coverage],  # module and group ids
    layout: Mapping[str, Position],
    activity: Mapping[str, Activity],
    findings: Sequence[schema.Finding] = (),
    ranking: Sequence[str] = (),
) -> schema.Analysis:
    nodes: list[schema.Node] = []
    for n in graph.nodes:
        act = activity.get(n.id)
        cov = coverage.get(n.id)
        pos = layout.get(n.id)
        nodes.append(
            schema.Node(
                id=n.id,
                level=n.level,
                parent=n.parent,
                name=n.name,
                path=n.path,
                language=n.language,
                role=n.role if n.level == "class" else None,
                collapsed=n.collapsed,
                metrics=schema.NodeMetrics(
                    lines=n.metrics.loc,
                    files=n.metrics.files,
                    classes=n.metrics.types,
                    methods=n.metrics.methods,
                    max_branches=n.metrics.complexity_max,
                    commits=act.commits if act else 0,
                    authors=act.authors if act else 0,
                ),
                coverage=to_coverage(cov) if cov is not None else None,
                position=schema.Position(x=pos.x, y=pos.y) if pos is not None else None,
            )
        )
    edges = [
        schema.Edge(
            id=edge_id(e.src, e.dst),
            src=e.src,
            dst=e.dst,
            level=e.level,
            references=e.weight,
            source_files=e.source_files,
            kinds=e.kinds,
            type_only=e.type_only,
        )
        for e in graph.edges
    ]
    groups = [
        schema.Group(id=g.id, name=g.name, modules=g.modules, collapsed=g.collapsed)
        for g in modules.groups
    ]
    return schema.Analysis(
        generated_at=generated_at,
        meta=meta,
        groups=tuple(groups),
        nodes=tuple(nodes),
        edges=tuple(edges),
        findings=tuple(findings),
        ranking=tuple(ranking),
        references_file=REFERENCES_FILE,
    )


def to_references(
    repo: str, sha: str, refs: Sequence[ResolvedRef], graph: ModelGraph
) -> schema.ReferenceTable:
    references = tuple(
        schema.Reference(
            id=r.id,
            source=r.source,
            target=r.target,
            target_text=r.target_text,
            kind=r.kind,
            usage=r.usage,
            type_only=r.type_only,
            status=r.status,
            candidates=r.candidates,
            barrel_chain=r.barrel_chain,
            via_barrel=r.via_barrel,
            evidence=schema.Evidence(file=r.file, start_line=r.line, end_line=r.line),
        )
        for r in sorted(refs, key=lambda r: r.id)
    )
    return schema.ReferenceTable(
        repo=repo,
        sha=sha,
        references=references,
        edge_references={edge_id(e.src, e.dst): e.reference_ids for e in graph.edges},
    )


def to_coverage(c: Coverage) -> schema.Coverage:
    return schema.Coverage(
        resolved=c.resolved,
        ambiguous=c.ambiguous,
        unresolved=c.unresolved,
        external=c.external,
        parse_error=c.parse_error,
        ratio=c.ratio,
    )


def edge_id(src: str, dst: str) -> str:
    return f"{src}->{dst}"


def dumps(model: schema.Analysis | schema.ReferenceTable) -> bytes:
    return orjson.dumps(model.model_dump(mode="json"), option=_JSON_OPTIONS) + b"\n"


def write_results(
    out_dir: Path, analysis: schema.Analysis, references: schema.ReferenceTable
) -> tuple[Path, Path]:
    out_dir.mkdir(parents=True, exist_ok=True)
    paths = (out_dir / ANALYSIS_FILE, out_dir / REFERENCES_FILE)
    for path, model in zip(paths, (analysis, references), strict=True):
        tmp = path.with_suffix(".json.tmp")
        tmp.write_bytes(dumps(model))
        tmp.replace(path)  # never leave a half-written contract file
    return paths


def analysis_hash(analysis: schema.Analysis) -> str:
    """sha256 of the canonical analysis without the `HASH_EXCLUDED` paths."""
    data: dict[str, object] = analysis.model_dump(mode="json")
    for path in schema.HASH_EXCLUDED:
        _drop(data, path.split("."))
    return hashlib.sha256(orjson.dumps(data, option=orjson.OPT_SORT_KEYS)).hexdigest()


def _drop(data: object, parts: list[str]) -> None:
    """Remove a dotted path (`[]` = every list item) from a JSON tree in place."""
    if not isinstance(data, dict):
        return
    tree = cast("dict[str, object]", data)
    head, rest = parts[0], parts[1:]
    if head.endswith("[]"):
        items = tree.get(head[:-2])
        for item in cast("list[object]", items) if isinstance(items, list) else []:
            if rest:
                _drop(item, rest)
    elif not rest:
        tree.pop(head, None)
    elif head in tree:
        _drop(tree[head], rest)

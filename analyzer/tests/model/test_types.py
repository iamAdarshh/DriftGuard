import msgspec
import pytest

from driftguard.model.types import (
    CoChange,
    Commit,
    Edge,
    Evidence,
    History,
    Import,
    Method,
    ModelGraph,
    Node,
    NodeMetrics,
    ParsedFile,
    Ref,
    Snapshot,
    Span,
    TypeDecl,
    node_id,
)

SNAP = Snapshot(name="head", sha="abc123", committed_at="2026-11-01T12:00:00+00:00")
METRICS = NodeMetrics(loc=10, types=1, methods=2, complexity_sum=3, complexity_max=2)


def _node(nid: str) -> Node:
    return Node(
        id=nid,
        level="class",
        parent="package:p",
        name=nid,
        path="A.java",
        language="java",
        role="service",
        metrics=METRICS,
    )


def _edge(src: str, dst: str) -> Edge:
    ev = Evidence(file="A.java", span=Span(start=3, end=3))
    return Edge(src=src, dst=dst, level="class", weight=1, kinds=("injects",), evidence=(ev,))


def _parsed_file() -> ParsedFile:
    method = Method(
        name="run",
        signature="public void run(Repo repo)",
        span=Span(start=5, end=9),
        complexity=2,
        is_public=True,
    )
    decl = TypeDecl(
        name="AService",
        fqn="p.AService",
        kind="class",
        span=Span(start=3, end=10),
        is_public=True,
        annotations=("Service",),
        methods=(method,),
    )
    return ParsedFile(
        path="src/p/AService.java",
        language="java",
        content_hash="0" * 64,
        package="p",
        loc=8,
        imports=(Import(target="q.Repo", line=1),),
        types=(decl,),
        refs=(Ref(src="p.AService", target="Repo", kind="injects", line=5),),
    )


def test_node_id() -> None:
    assert node_id("class", "p.AService") == "class:p.AService"


@pytest.mark.parametrize(("start", "end"), [(0, 1), (5, 4)])
def test_span_rejects_invalid(start: int, end: int) -> None:
    with pytest.raises(ValueError, match="invalid span"):
        Span(start=start, end=end)


def test_structs_are_frozen() -> None:
    span = Span(start=1, end=2)
    with pytest.raises(AttributeError):
        span.start = 3  # pyright: ignore[reportAttributeAccessIssue] -- asserting immutability


def test_parsed_file_roundtrips_through_parse_cache_encoding() -> None:
    pf = _parsed_file()
    raw = msgspec.msgpack.encode(pf)
    assert msgspec.msgpack.decode(raw, type=ParsedFile) == pf
    assert msgspec.msgpack.encode(msgspec.msgpack.decode(raw, type=ParsedFile)) == raw


def test_decoding_runs_validation() -> None:
    raw = msgspec.msgpack.encode({"start": 9, "end": 1})
    with pytest.raises(msgspec.ValidationError, match="invalid span"):
        msgspec.msgpack.decode(raw, type=Span)


def test_model_graph_accepts_sorted_unique() -> None:
    graph = ModelGraph(
        snapshot=SNAP,
        nodes=(_node("class:a"), _node("class:b")),
        edges=(_edge("class:a", "class:b"), _edge("class:b", "class:a")),
    )
    assert len(graph.nodes) == 2


@pytest.mark.parametrize("ids", [("class:b", "class:a"), ("class:a", "class:a")])
def test_model_graph_rejects_unsorted_or_duplicate_nodes(ids: tuple[str, str]) -> None:
    with pytest.raises(ValueError, match="nodes by id"):
        ModelGraph(snapshot=SNAP, nodes=tuple(_node(i) for i in ids), edges=())


def test_model_graph_rejects_unsorted_edges() -> None:
    with pytest.raises(ValueError, match="edges"):
        ModelGraph(
            snapshot=SNAP,
            nodes=(),
            edges=(_edge("class:b", "class:a"), _edge("class:a", "class:b")),
        )


def test_co_change_requires_ordered_pair() -> None:
    with pytest.raises(ValueError, match="not ordered"):
        CoChange(a="b.java", b="a.java", count=3)


def test_history_rejects_unsorted_commits() -> None:
    def commit(ts: int, sha: str) -> Commit:
        return Commit(sha=sha, timestamp=ts, author="a@x", message="m", files=("A.java",))

    with pytest.raises(ValueError, match="commits"):
        History(
            since="2024-11-01",
            churn_since="2025-11-01",
            until_sha="abc123",
            commits=(commit(2, "b"), commit(1, "a")),
            churn=(),
            co_change=(),
            renames=(),
        )

"""A service file has a branch-heavy method and three human commits."""

from hashlib import sha256

import pytest

from driftguard.analyse.detectors.hotspot import validate_hotspot_finding
from driftguard.model.types import (
    Commit,
    FileChurn,
    History,
    Method,
    ModelGraph,
    Node,
    NodeMetrics,
    ParsedFile,
    Snapshot,
    Span,
    TypeDecl,
)
from driftguard.schema import Evidence, Fact, Finding

SHA = "a" * 40
PATH = "src/OrderService.java"
CLASS = "class:OrderService"
SOURCE = b"class OrderService {\n  void run() { if (ready) save(); }\n}\n"
METHOD = Method(
    name="run", signature="void run()", span=Span(start=2, end=2), branches=1, is_public=False
)


def _inputs() -> tuple[ModelGraph, ParsedFile, History]:
    graph = ModelGraph(
        snapshot=Snapshot(name="head", sha=SHA, committed_at="2026-11-28T10:00:00Z"),
        nodes=(
            Node(
                id=CLASS,
                level="class",
                parent="package:src",
                name="OrderService",
                path=PATH,
                language="java",
                role="service",
                metrics=NodeMetrics(loc=3, types=1, methods=1, complexity_sum=1, complexity_max=1),
            ),
        ),
        edges=(),
    )
    parsed = ParsedFile(
        path=PATH,
        language="java",
        content_hash=sha256(SOURCE).hexdigest(),
        package="src",
        loc=3,
        imports=(),
        types=(
            TypeDecl(
                name="OrderService",
                fqn="OrderService",
                kind="class",
                span=Span(start=1, end=3),
                is_public=False,
                annotations=(),
                methods=(METHOD,),
            ),
        ),
        refs=(),
    )
    commits = tuple(
        Commit(
            sha=str(n) * 40,
            timestamp=n,
            author="developer@example.org",
            message=f"Change {n}",
            files=(PATH,),
        )
        for n in range(1, 4)
    )
    history = History(
        since="2025-11-28",
        until_sha=SHA,
        commits=commits,
        churn=(FileChurn(path=PATH, commits=3, lines_added=6, lines_deleted=3, authors=1),),
        renames=(),
        excluded_bulk=0,
        excluded_bot=0,
    )
    return graph, parsed, history


def _finding() -> Finding:
    return Finding(
        id=f"hotspot:{CLASS}",
        type="hotspot",
        label="maintenance_hypothesis",
        dimension="change_risk",
        level="class",
        title="OrderService is active and branch-heavy",
        group="orders",
        nodes=(CLASS,),
        evidence=(Evidence(file=PATH, start_line=2, end_line=2),),
        commits=("1" * 40,),
        facts=(
            Fact(name="method_branches", value=1, unit="branches"),
            Fact(name="qualifying_commits", value=3, unit="commits"),
        ),
        first_inspection="Inspect OrderService.run at src/OrderService.java:2.",
    )


def _reader(sha: str, path: str) -> bytes | None:
    return SOURCE if sha == SHA and path == PATH else None


def test_current_method_and_three_file_commits_support_hotspot() -> None:
    graph, parsed, history = _inputs()
    finding = _finding()
    assert (
        validate_hotspot_finding(finding, graph, parsed, METHOD, history, SHA, _reader) is finding
    )


def test_two_qualifying_commits_do_not_support_hotspot() -> None:
    graph, parsed, history = _inputs()
    history = History(
        since=history.since,
        until_sha=history.until_sha,
        commits=history.commits[:2],
        churn=(FileChurn(path=PATH, commits=2, lines_added=4, lines_deleted=2, authors=1),),
        renames=(),
        excluded_bulk=0,
        excluded_bot=0,
    )
    with pytest.raises(ValueError, match="at least three qualifying"):
        validate_hotspot_finding(_finding(), graph, parsed, METHOD, history, SHA, _reader)


def test_a_commit_on_another_file_cannot_be_cited() -> None:
    graph, parsed, history = _inputs()
    finding = _finding().model_copy(update={"commits": ("9" * 40,)})
    with pytest.raises(ValueError, match="representative commits"):
        validate_hotspot_finding(finding, graph, parsed, METHOD, history, SHA, _reader)


def test_method_must_come_from_current_parsed_file() -> None:
    graph, parsed, history = _inputs()
    other = Method(
        name="other", signature="void other()", span=METHOD.span, branches=1, is_public=False
    )
    with pytest.raises(ValueError, match="absent from the parsed"):
        validate_hotspot_finding(_finding(), graph, parsed, other, history, SHA, _reader)


def test_parsed_hash_must_match_pinned_blob() -> None:
    graph, parsed, history = _inputs()

    def changed_reader(sha: str, path: str) -> bytes | None:
        return b"changed\n" if sha == SHA and path == PATH else None

    with pytest.raises(ValueError, match="does not match the snapshot blob"):
        validate_hotspot_finding(_finding(), graph, parsed, METHOD, history, SHA, changed_reader)

"""A parsed Java service has a current method and three file commits."""

from typing import TYPE_CHECKING

import pytest

from driftguard.analyse.detectors.hotspot import validate_hotspot_finding
from driftguard.config import RepoConfig, Snapshots
from driftguard.model.graph import build_graph
from driftguard.model.modules import build_modules
from driftguard.model.types import Commit, FileChurn, History, Snapshot
from driftguard.parse.config import ConfigIndex
from driftguard.parse.java import parse_java
from driftguard.parse.resolve.java import resolve_java
from driftguard.schema import Evidence, Fact, Finding

if TYPE_CHECKING:
    from driftguard.model.types import ModelGraph, ParsedFile

SHA = "a" * 40
PATH = "src/OrderService.java"
CLASS = "class:demo.OrderService"
SOURCE = b"""package demo;
@Service class OrderService {
    void run() { if (ready) save(); }
}
"""
PARSED = parse_java(PATH, SOURCE)
METHOD = next(method for method in PARSED.types[0].methods if method.name == "run")
REPO = RepoConfig(
    id="hotspot-demo",
    url="https://example.com/hotspot-demo",
    role="robustness",
    snapshots=Snapshots(head=SHA),
    languages=("java",),
)
CONFIGS = ConfigIndex(manifests=("pom.xml",))


def _inputs() -> tuple[ModelGraph, ParsedFile, History]:
    graph = build_graph(
        Snapshot(name="head", sha=SHA, committed_at="2026-11-28T10:00:00Z"),
        (PARSED,),
        resolve_java((PARSED,)),
        build_modules(REPO, (PARSED,), CONFIGS),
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
    return graph, PARSED, history


def _finding() -> Finding:
    return Finding(
        id=f"hotspot:{CLASS}",
        type="hotspot",
        label="maintenance_hypothesis",
        dimension="change_risk",
        level="class",
        title="OrderService is active and branch-heavy",
        group="src",
        nodes=(CLASS,),
        evidence=(Evidence(file=PATH, start_line=METHOD.span.start, end_line=METHOD.span.end),),
        commits=("1" * 40,),
        facts=(
            Fact(name="method_branches", value=METHOD.branches, unit="branches"),
            Fact(name="qualifying_commits", value=3, unit="commits"),
        ),
        first_inspection=f"Inspect OrderService.run at {PATH}:{METHOD.span.start}.",
    )


def _reader(sha: str, path: str) -> bytes | None:
    return SOURCE if sha == SHA and path == PATH else None


def test_parsed_current_method_and_three_file_commits_support_hotspot() -> None:
    graph, parsed, history = _inputs()
    assert parsed.parse_errors == 0
    assert METHOD.branches == 1
    assert any(node.id == CLASS and node.role == "service" for node in graph.nodes)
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


def test_method_evidence_must_match_current_parsed_span() -> None:
    graph, parsed, history = _inputs()
    finding = _finding().model_copy(
        update={"evidence": (Evidence(file=PATH, start_line=1, end_line=1),)}
    )
    with pytest.raises(ValueError, match="must cite the current method span"):
        validate_hotspot_finding(finding, graph, parsed, METHOD, history, SHA, _reader)


def test_parsed_hash_must_match_pinned_blob() -> None:
    graph, parsed, history = _inputs()

    def changed_reader(sha: str, path: str) -> bytes | None:
        return b"changed\n" if sha == SHA and path == PATH else None

    with pytest.raises(ValueError, match="does not match the snapshot blob"):
        validate_hotspot_finding(_finding(), graph, parsed, METHOD, history, SHA, changed_reader)

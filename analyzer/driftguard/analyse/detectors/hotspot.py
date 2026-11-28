"""Evidence checks for a current-file maintenance hotspot."""

from hashlib import sha256
from typing import TYPE_CHECKING

from driftguard.analyse.evidence import ReadBlob, span_keys, validate_basics, validate_spans

if TYPE_CHECKING:
    from driftguard.model.types import History, Method, ModelGraph, ParsedFile
    from driftguard.schema import Finding


def validate_hotspot_finding(
    finding: Finding,
    graph: ModelGraph,
    parsed_file: ParsedFile,
    method: Method,
    history: History,
    report_sha: str,
    read_blob: ReadBlob,
) -> Finding:
    """Verify the current method and qualifying file commits cited by a hotspot.

    Activity and branch percentiles are detector eligibility, checked separately.
    This does not claim the method itself changed in the cited commits.
    """
    validate_basics(finding, graph, report_sha)
    if history.until_sha != report_sha:
        raise ValueError("hotspot history SHA differs from report SHA")
    if finding.type != "hotspot" or finding.level != "class":
        raise ValueError("expected a class-level hotspot finding")
    if finding.label != "maintenance_hypothesis" or finding.dimension != "change_risk":
        raise ValueError("hotspot has the wrong evidence classification")
    if finding.tactics:
        raise ValueError("hotspot has no supported deterministic tactic")
    if len(finding.nodes) != 1 or finding.id != f"hotspot:{finding.nodes[0]}":
        raise ValueError("hotspot needs one stable class node ID")
    node = next((n for n in graph.nodes if n.id == finding.nodes[0]), None)
    if node is None or node.level != "class" or node.path != parsed_file.path:
        raise ValueError("hotspot class node is absent or does not own the source file")
    if method not in (m for decl in parsed_file.types for m in decl.methods):
        raise ValueError("hotspot method is absent from the parsed current file")
    if span_keys(finding.evidence) != ((parsed_file.path, method.span.start, method.span.end),):
        raise ValueError("hotspot evidence must cite the current method span")

    blob = read_blob(report_sha, parsed_file.path)
    if blob is None or sha256(blob).hexdigest() != parsed_file.content_hash:
        raise ValueError("hotspot parsed file does not match the snapshot blob")
    validate_spans(finding.evidence, report_sha, read_blob)

    qualifying = {
        commit.sha
        for commit in history.commits
        if not commit.is_bot and parsed_file.path in commit.files
    }
    churn = next((item for item in history.churn if item.path == parsed_file.path), None)
    if len(qualifying) < 3 or churn is None or churn.commits != len(qualifying):
        raise ValueError("hotspot needs at least three qualifying file commits")
    if not finding.commits or not set(finding.commits) <= qualifying:
        raise ValueError("hotspot representative commits must qualify for this file")
    facts = {fact.name: fact.value for fact in finding.facts}
    if facts.get("qualifying_commits") != len(qualifying):
        raise ValueError("hotspot qualifying-commit fact disagrees with history")
    if facts.get("method_branches") != method.branches:
        raise ValueError("hotspot branch-count fact disagrees with the current method")
    return finding

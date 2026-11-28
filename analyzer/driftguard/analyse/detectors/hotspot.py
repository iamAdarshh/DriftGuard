"""Evidence checks for a current-file maintenance hotspot."""

from hashlib import sha256
from typing import TYPE_CHECKING

from driftguard import schema
from driftguard.analyse.config import HOTSPOT_MIN_PERCENTILE
from driftguard.analyse.evidence import (
    ReadBlob,
    publish,
    span_keys,
    validate_basics,
    validate_spans,
)
from driftguard.analyse.ranking import percentile_ranks

if TYPE_CHECKING:
    from driftguard.model.types import History, Method, ModelGraph, Node, ParsedFile, TypeDecl
    from driftguard.pipeline import AnalysisContext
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
    if finding.tactics not in ((), ("increase_cohesion",)):
        # "increase cohesion" only when the class is also oversized (registry, PLAN 4.3)
        raise ValueError("hotspot tactic must be none or increase cohesion")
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


def _most_branchy(file: ParsedFile) -> tuple[TypeDecl, Method] | None:
    methods = ((decl, method) for decl in file.types for method in decl.methods)
    return min(
        methods,
        key=lambda pair: (
            -pair[1].branches,
            pair[1].span.start,
            pair[1].name,
            pair[0].fqn,
        ),
        default=None,
    )


def _class_node(file: ParsedFile, decl: TypeDecl, nodes: dict[str, Node]) -> Node | None:
    key = file.path if file.language == "typescript" else decl.fqn
    return nodes.get(f"class:{key}") or nodes.get(f"class:{key}@{file.path}")


class HotspotDetector:
    """Find active production files whose current method is unusually branch-heavy.

    File commits support activity only; we never claim that the cited method
    itself changed in those commits.
    """

    def detect(self, context: AnalysisContext) -> tuple[schema.Finding, ...]:
        graph = context.graph
        nodes = {node.id: node for node in graph.nodes}
        modules = {module.id: module for module in context.modules.modules}
        churn = {item.path: item for item in context.history.churn}
        findings: list[schema.Finding] = []

        for language in ("java", "typescript"):
            files = [file for file in context.files if file.language == language]
            if not files:
                continue
            activity = {
                file.path: float(churn[file.path].commits) if file.path in churn else 0.0
                for file in files
            }
            branchiness = {
                file.path: float(best[1].branches if (best := _most_branchy(file)) else 0)
                for file in files
            }
            activity_pct = percentile_ranks(activity)
            branch_pct = percentile_ranks(branchiness)
            for file in files:
                file_churn = churn.get(file.path)
                best = _most_branchy(file)
                if (
                    file_churn is None
                    or file_churn.commits < 3
                    or best is None
                    or activity_pct[file.path] < HOTSPOT_MIN_PERCENTILE
                    or branch_pct[file.path] < HOTSPOT_MIN_PERCENTILE
                ):
                    continue
                decl, method = best
                node = _class_node(file, decl, nodes)
                if node is None:
                    continue
                parent = nodes.get(node.parent or "")
                module = nodes.get(parent.parent or "") if parent is not None else None
                if module is None or module.id not in modules:
                    continue
                qualifying = sorted(
                    (
                        commit
                        for commit in context.history.commits
                        if not commit.is_bot and file.path in commit.files
                    ),
                    key=lambda commit: (commit.timestamp, commit.sha),
                    reverse=True,
                )
                if len(qualifying) != file_churn.commits:
                    continue
                commits = tuple(sorted(commit.sha for commit in qualifying[:3]))
                finding = schema.Finding(
                    id=f"hotspot:{node.id}",
                    type="hotspot",
                    label="maintenance_hypothesis",
                    dimension="change_risk",
                    level="class",
                    title=(
                        f"{node.name} changed in {file_churn.commits:,} commits and has a "
                        f"{method.branches:,}-branch method"
                    ),
                    group=modules[module.id].group,
                    nodes=(node.id,),
                    evidence=(
                        schema.Evidence(
                            file=file.path, start_line=method.span.start, end_line=method.span.end
                        ),
                    ),
                    commits=commits,
                    facts=(
                        schema.Fact(
                            name="file_churn",
                            value=file_churn.lines_added + file_churn.lines_deleted,
                            unit="lines changed",
                        ),
                        schema.Fact(
                            name="method_branches",
                            value=method.branches,
                            unit="branches",
                            percentile=branch_pct[file.path],
                        ),
                        schema.Fact(
                            name="qualifying_commits",
                            value=file_churn.commits,
                            unit="commits",
                            percentile=activity_pct[file.path],
                        ),
                    ),
                    activity_percentile=activity_pct[file.path],
                    exposure_percentile=branch_pct[file.path],
                    first_inspection=(
                        f"Inspect {node.name}.{method.name} at {file.path}:{method.span.start} "
                        "and the cited file commits."
                    ),
                )
                published = publish(
                    validate_hotspot_finding,
                    finding,
                    graph,
                    file,
                    method,
                    context.history,
                    graph.snapshot.sha,
                    context.read_blob,
                )
                if published is not None:
                    findings.append(published)
        return tuple(sorted(findings, key=lambda finding: finding.id))

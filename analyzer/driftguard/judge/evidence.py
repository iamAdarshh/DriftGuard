"""Select exact, numbered evidence from the same snapshot as the finding."""

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Callable

    from driftguard import schema
    from driftguard.model.types import History

type ReadSource = Callable[[str], tuple[str, ...]]


def make_packet(
    finding: schema.Finding,
    references: dict[str, schema.Reference],
    read_source: ReadSource,
    history: History,
    *,
    context_lines: int,
    commit_limit: int,
    excerpt_lines: int = 40,
) -> tuple[dict[str, object], frozenset[str]]:
    selected = [references[ref] for ref in finding.reference_ids if ref in references]
    spans = {(e.file, e.start_line, e.end_line): e for e in finding.evidence}
    for ref in selected:
        e = ref.evidence
        spans.setdefault((e.file, e.start_line, e.end_line), e)
    primary = selected[0].evidence if selected else finding.evidence[0]
    if finding.type == "hotspot":
        primary = max(finding.evidence, key=lambda e: e.end_line - e.start_line)
    excerpts: dict[str, dict[str, object]] = {}
    citation_ids: dict[tuple[str, int, int], str] = {}
    for key, span in spans.items():
        lines = read_source(span.file)
        if span.end_line > len(lines):
            return {}, frozenset()
        padding = context_lines if span == primary else 0
        start = max(1, span.start_line - padding)
        limit = excerpt_lines if span == primary else min(excerpt_lines, 8)
        end = min(len(lines), span.end_line + padding, span.start_line + limit - 1)
        evidence_id = f"span:{span.file}:{start}-{end}"
        citation_ids[key] = evidence_id
        excerpts[evidence_id] = {
            "span": {"file": span.file, "start_line": start, "end_line": end},
            "lines": [f"{n}: {lines[n - 1]}" for n in range(start, end + 1)],
        }

    paths = {span.file for span in spans.values()}
    commits: list[dict[str, str]] = []
    if commit_limit:
        for commit in reversed(history.commits):
            if not commit.is_bot and not paths.isdisjoint(commit.files):
                commits.append({"sha": commit.sha, "subject": commit.message})
                if len(commits) == commit_limit:
                    break

    return {
        "finding": finding.id,
        "title": finding.title,
        "type": finding.type,
        "label": finding.label,
        "level": finding.level,
        "nodes": finding.nodes,
        "first_inspection": finding.first_inspection,
        "facts": [fact.model_dump(exclude_none=True) for fact in finding.facts],
        "allowed_tactics": [*finding.tactics, "none", "insufficient_evidence"],
        "excerpts": excerpts,
        "references": [
            {
                "id": ref.id,
                "kind": ref.kind,
                "source": ref.source,
                "target": ref.target or ref.target_text,
                "type_only": ref.type_only,
                "evidence_id": citation_ids[
                    (ref.evidence.file, ref.evidence.start_line, ref.evidence.end_line)
                ],
            }
            for ref in selected
        ],
        "commits": commits,
    }, frozenset(excerpts)

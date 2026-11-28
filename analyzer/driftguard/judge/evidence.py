"""Select exact, numbered evidence from the same snapshot as the finding."""

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Callable

    from driftguard import schema
    from driftguard.model.types import History

type ReadSource = Callable[[str], tuple[str, ...]]

MAX_NODES = 12  # a 33-module cycle names its first 12 and the count


def make_packet(
    finding: schema.Finding,
    references: dict[str, schema.Reference],
    read_source: ReadSource,
    history: History,
    *,
    context_lines: int,
    commit_limit: int,
    max_lines: int | None = None,
) -> tuple[dict[str, object], frozenset[str]]:
    """One bounded, line-numbered packet. `max_lines` caps each excerpt (a long
    method keeps its first lines and says how many were left out)."""
    selected = [references[ref] for ref in finding.reference_ids if ref in references]
    spans = {f"span:{e.file}:{e.start_line}-{e.end_line}": e for e in finding.evidence}
    spans.update({ref.id: ref.evidence for ref in selected})
    excerpts: dict[str, dict[str, object]] = {}
    for evidence_id, span in spans.items():
        lines = read_source(span.file)
        if span.end_line <= len(lines):
            padding = context_lines if not excerpts else 0
            start = max(1, span.start_line - padding)
            end = min(len(lines), span.end_line + padding)
            shown = end if max_lines is None else min(end, start + max_lines - 1)
            numbered = [f"{n}: {lines[n - 1]}" for n in range(start, shown + 1)]
            if shown < end:
                numbered.append(f"... {end - shown} more lines to {end}")
            excerpts[evidence_id] = {"span": span.model_dump(), "lines": numbered}

    paths = {span.file for span in spans.values()}
    commits: list[dict[str, str]] = []
    if commit_limit:
        for commit in reversed(history.commits):
            if not paths.isdisjoint(commit.files):
                commits.append({"sha": commit.sha, "subject": commit.message})
                if len(commits) == commit_limit:
                    break

    return {
        "finding": finding.id,
        "title": finding.title,
        "type": finding.type,
        "level": finding.level,
        "nodes": finding.nodes[:MAX_NODES],
        "node_count": len(finding.nodes),
        "first_inspection": finding.first_inspection,
        "facts": [fact.model_dump(exclude_none=True) for fact in finding.facts],
        "allowed_tactics": [*finding.tactics, "none", "insufficient_evidence"],
        "excerpts": excerpts,
        "references": [
            {"id": ref.id, "kind": ref.kind, "source": ref.source, "target": ref.target}
            for ref in selected
            if ref.id in excerpts
        ],
        "commits": commits,
    }, frozenset(excerpts)

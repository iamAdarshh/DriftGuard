"""Checks shared by finding evidence at the report boundary."""

from collections.abc import Callable, Sequence
from pathlib import PurePosixPath
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from driftguard.model.types import ModelGraph
    from driftguard.schema import Evidence, Finding

type ReadBlob = Callable[[str, str], bytes | None]  # (snapshot SHA, repo-relative path)
type SpanKey = tuple[str, int, int]


def span_keys(evidence: Sequence[Evidence]) -> tuple[SpanKey, ...]:
    return tuple((item.file, item.start_line, item.end_line) for item in evidence)


def validate_basics(finding: Finding, graph: ModelGraph, report_sha: str) -> None:
    if graph.snapshot.sha != report_sha:
        raise ValueError("finding snapshot SHA differs from report SHA")
    if not finding.first_inspection.strip():
        raise ValueError("finding needs a concrete first inspection")
    if not finding.facts:
        raise ValueError("finding needs raw facts")
    names = tuple(fact.name for fact in finding.facts)
    if names != tuple(sorted(set(names))):
        raise ValueError("finding facts must be sorted and unique")
    for name, values in (
        ("reference IDs", finding.reference_ids),
        ("commits", finding.commits),
    ):
        if values != tuple(sorted(set(values))):
            raise ValueError(f"finding {name} must be sorted and unique")
    keys = span_keys(finding.evidence)
    if keys != tuple(sorted(set(keys))):
        raise ValueError("finding evidence must be sorted and unique")


def validate_spans(evidence: Sequence[Evidence], sha: str, read_blob: ReadBlob) -> None:
    """Check that every cited 1-based span fits a file in the pinned tree."""
    line_counts: dict[str, int] = {}
    for path, _, end_line in span_keys(evidence):
        posix_path = PurePosixPath(path)
        if not path or posix_path.is_absolute() or ".." in posix_path.parts:
            raise ValueError(f"invalid source path: {path}")
        if path not in line_counts:
            blob = read_blob(sha, path)
            if blob is None:
                raise ValueError(f"source path missing at snapshot: {path}")
            line_counts[path] = len(blob.splitlines())
        if end_line > line_counts[path]:
            raise ValueError(f"source span exceeds snapshot blob: {path}:{end_line}")

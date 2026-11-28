"""Single-pass history: one `git log --numstat -M -z`, aggregated with Polars.

- Renames are followed: every change is attributed to the file's path at `head`.
- Commits touching more than `max_files` files (bulk renames, formatting) are
  left out of churn and co-change, but their renames are still recorded.
- Only analysed paths (the `include` filter) are kept.
"""

from datetime import UTC, date, datetime
from typing import TYPE_CHECKING

import polars as pl

from driftguard.git.run import git
from driftguard.model.types import CoChange, Commit, FileChurn, History, Rename

if TYPE_CHECKING:
    from collections.abc import Callable
    from pathlib import Path

MAX_FILES_PER_COMMIT = 50
MIN_CO_CHANGE = 2  # pairs seen once are noise

_RECORD = "\x1e"
_FIELD = "\x1f"
_TRAILER = "\x1d"
_FORMAT = (
    f"--format={_RECORD}%H{_FIELD}%ct{_FIELD}%ae{_FIELD}%s{_FIELD}"
    f"%(trailers:key=Co-authored-by,valueonly,separator={_TRAILER}){_FIELD}"
)


class _Change:
    __slots__ = ("added", "deleted", "old", "path")

    def __init__(self, path: str, added: int, deleted: int, old: str | None) -> None:
        self.path = path
        self.added = added
        self.deleted = deleted
        self.old = old  # set for renames


class _RawCommit:
    __slots__ = ("author", "changes", "co_authors", "message", "sha", "timestamp")

    def __init__(
        self, sha: str, timestamp: int, author: str, message: str, co_authors: tuple[str, ...]
    ) -> None:
        self.sha = sha
        self.timestamp = timestamp
        self.author = author
        self.message = message
        self.co_authors = co_authors
        self.changes: list[_Change] = []


def read_history(
    repo: Path,
    head: str,
    *,
    since: date,
    churn_since: date,
    include: Callable[[str], bool],
    max_files: int = MAX_FILES_PER_COMMIT,
    min_co_change: int = MIN_CO_CHANGE,
) -> History:
    out = git(
        repo,
        "-c",
        "diff.renameLimit=10000",
        "log",
        head,
        "--no-merges",
        "-M",
        "--numstat",
        "-z",
        f"--since={since.isoformat()}T00:00:00Z",
        _FORMAT,
    )
    raw = parse_log(out.decode("utf-8", "replace"))
    return _aggregate(
        raw,
        head=head,
        since=since,
        churn_since=churn_since,
        include=include,
        max_files=max_files,
        min_co_change=min_co_change,
    )


def parse_log(text: str) -> list[_RawCommit]:
    """Parse `git log -z --numstat` output produced with `_FORMAT` (newest first)."""
    commits: list[_RawCommit] = []
    for record in text.split(_RECORD):
        if not record:
            continue
        sha, ts, author, message, trailers, body = record.split(_FIELD, 5)
        commit = _RawCommit(
            sha=sha,
            timestamp=int(ts),
            author=author.strip().lower(),
            message=message.strip(),
            co_authors=_co_authors(trailers),
        )
        tokens = body.split("\0")
        i = 0
        while i < len(tokens):
            token = tokens[i].lstrip("\n")
            i += 1
            if not token:
                continue
            added, deleted, path = token.split("\t", 2)
            old: str | None = None
            if not path:  # rename: `added\tdeleted\t\0old\0new\0`
                old, path = tokens[i], tokens[i + 1]
                i += 2
            commit.changes.append(_Change(path, _count(added), _count(deleted), old))
        commits.append(commit)
    return commits


def _count(field: str) -> int:
    return 0 if field == "-" else int(field)  # `-` = binary file


def _co_authors(trailers: str) -> tuple[str, ...]:
    emails: set[str] = set()
    for value in trailers.split(_TRAILER):
        value = value.strip()
        if not value:
            continue
        _, _, rest = value.partition("<")
        emails.add((rest.rstrip(">") if rest else value).strip().lower())
    return tuple(sorted(emails))


def _epoch(day: date) -> int:
    return int(datetime(day.year, day.month, day.day, tzinfo=UTC).timestamp())


def _aggregate(
    raw: list[_RawCommit],
    *,
    head: str,
    since: date,
    churn_since: date,
    include: Callable[[str], bool],
    max_files: int,
    min_co_change: int,
) -> History:
    # Newest first: map every historical path to its path at `head`.
    current: dict[str, str] = {}
    renames: list[Rename] = []
    commits: list[Commit] = []
    rows_sha: list[str] = []
    rows_ts: list[int] = []
    rows_author: list[str] = []
    rows_path: list[str] = []
    rows_added: list[int] = []
    rows_deleted: list[int] = []

    for commit in raw:
        paths: set[str] = set()
        for change in commit.changes:
            path = current.get(change.path, change.path)
            if change.old is not None:
                current[change.old] = path
                renames.append(Rename(old_path=change.old, new_path=change.path, sha=commit.sha))
            if include(path):
                paths.add(path)
                if len(commit.changes) <= max_files:
                    rows_sha.append(commit.sha)
                    rows_ts.append(commit.timestamp)
                    rows_author.append(commit.author)
                    rows_path.append(path)
                    rows_added.append(change.added)
                    rows_deleted.append(change.deleted)
        if paths and len(commit.changes) <= max_files:
            commits.append(
                Commit(
                    sha=commit.sha,
                    timestamp=commit.timestamp,
                    author=commit.author,
                    message=commit.message,
                    files=tuple(sorted(paths)),
                    co_authors=commit.co_authors,
                )
            )

    changes = pl.DataFrame(
        {
            "sha": rows_sha,
            "ts": rows_ts,
            "author": rows_author,
            "path": rows_path,
            "added": rows_added,
            "deleted": rows_deleted,
        },
        schema={
            "sha": pl.String,
            "ts": pl.Int64,
            "author": pl.String,
            "path": pl.String,
            "added": pl.Int64,
            "deleted": pl.Int64,
        },
    )
    return History(
        since=since.isoformat(),
        churn_since=churn_since.isoformat(),
        until_sha=head,
        commits=tuple(sorted(commits, key=lambda c: (c.timestamp, c.sha))),
        churn=_churn(changes, _epoch(churn_since)),
        co_change=_co_change(changes, min_co_change),
        renames=tuple(sorted(set(renames), key=lambda r: (r.sha, r.old_path))),
    )


def _churn(changes: pl.DataFrame, since_ts: int) -> tuple[FileChurn, ...]:
    per_file = (
        changes.filter(pl.col("ts") >= since_ts)
        .group_by("path")
        .agg(
            pl.col("sha").n_unique().alias("commits"),
            pl.col("added").sum().alias("added"),
            pl.col("deleted").sum().alias("deleted"),
            pl.col("author").n_unique().alias("authors"),
        )
        .sort("path")
    )
    return tuple(
        FileChurn(
            path=str(row["path"]),
            commits=int(row["commits"]),
            lines_added=int(row["added"]),
            lines_deleted=int(row["deleted"]),
            authors=int(row["authors"]),
        )
        for row in per_file.iter_rows(named=True)
    )


def _co_change(changes: pl.DataFrame, min_count: int) -> tuple[CoChange, ...]:
    touched = changes.select("sha", "path").unique()
    pairs = (
        touched.join(touched, on="sha", suffix="_b")
        .filter(pl.col("path") < pl.col("path_b"))
        .group_by("path", "path_b")
        .agg(pl.len().alias("count"))
        .filter(pl.col("count") >= min_count)
        .sort("path", "path_b")
    )
    return tuple(
        CoChange(a=str(row["path"]), b=str(row["path_b"]), count=int(row["count"]))
        for row in pairs.iter_rows(named=True)
    )

"""Single-pass history: one `git log --numstat -M -z`, aggregated with Polars.

PLAN 3.1: 12 months of non-merge history ending at a snapshot.
- Renames are followed: every change is attributed to the file's path at the snapshot.
- Bulk commits (> `max_files` files, e.g. formatting or mass renames) are left
  out of activity, but their renames are still recorded for snapshot matching.
- Bot commits stay in `commits` (flagged, for AI provenance) but not in activity.
- Only analysed paths (the `include` filter) are kept. Excluded counts are reported.
"""

import re
from datetime import UTC, date, datetime
from typing import TYPE_CHECKING

import polars as pl

from driftguard.git.run import git
from driftguard.model.types import Commit, FileChurn, History, Rename

if TYPE_CHECKING:
    from collections.abc import Callable
    from pathlib import Path

HISTORY_MONTHS = 12
MAX_FILES_PER_COMMIT = 50

# `dependabot[bot]`, `github-actions[bot]`, `renovate-bot`, `ci-bot@...`, ...
_BOT = re.compile(r"\[bot\]|(^|[^a-z0-9])bot([^a-z0-9]|$)|dependabot|renovate|github-actions")

_RECORD = "\x1e"
_FIELD = "\x1f"
_TRAILER = "\x1d"
_FORMAT = (
    f"--format={_RECORD}%H{_FIELD}%ct{_FIELD}%ae{_FIELD}%an{_FIELD}%s{_FIELD}"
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
    __slots__ = ("author", "changes", "co_authors", "is_bot", "message", "sha", "timestamp")

    def __init__(
        self,
        sha: str,
        timestamp: int,
        author: str,
        is_bot: bool,
        message: str,
        co_authors: tuple[str, ...],
    ) -> None:
        self.sha = sha
        self.timestamp = timestamp
        self.author = author
        self.is_bot = is_bot
        self.message = message
        self.co_authors = co_authors
        self.changes: list[_Change] = []


def is_bot_author(email: str, name: str) -> bool:
    return bool(_BOT.search(email.lower()) or _BOT.search(name.lower()))


def read_history(
    repo: Path,
    snapshot_sha: str,
    *,
    since: date,
    include: Callable[[str], bool],
    max_files: int = MAX_FILES_PER_COMMIT,
) -> History:
    out = git(
        repo,
        "-c",
        "diff.renameLimit=10000",
        "log",
        snapshot_sha,
        "--no-merges",
        "-M",
        "--numstat",
        "-z",
        f"--since={since.isoformat()}T00:00:00Z",
        _FORMAT,
    )
    raw = parse_log(out.decode("utf-8", "replace"))
    return aggregate(
        raw, snapshot_sha=snapshot_sha, since=since, include=include, max_files=max_files
    )


def parse_log(text: str) -> list[_RawCommit]:
    """Parse `git log -z --numstat` output produced with `_FORMAT` (newest first)."""
    commits: list[_RawCommit] = []
    for record in text.split(_RECORD):
        if not record:
            continue
        sha, ts, email, name, message, trailers, body = record.split(_FIELD, 6)
        commit = _RawCommit(
            sha=sha,
            timestamp=int(ts),
            author=email.strip().lower(),
            is_bot=is_bot_author(email, name),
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


def aggregate(
    raw: list[_RawCommit],
    *,
    snapshot_sha: str,
    since: date,
    include: Callable[[str], bool],
    max_files: int = MAX_FILES_PER_COMMIT,
) -> History:
    # Newest first: map every historical path to its path at the snapshot.
    current: dict[str, str] = {}
    renames: set[Rename] = set()
    commits: list[Commit] = []
    excluded_bulk = 0
    excluded_bot = 0
    rows = _Rows()
    since_ts = _epoch(since)

    for commit in raw:
        paths: set[str] = set()
        analysed: list[_Change] = []
        for change in commit.changes:
            path = current.get(change.path, change.path)
            if change.old is not None:
                current[change.old] = path
                renames.add(Rename(old_path=change.old, new_path=change.path, sha=commit.sha))
            if include(path):
                paths.add(path)
                analysed.append(_Change(path, change.added, change.deleted, None))
        # The shallow-clone boundary commit can predate the window; never count it.
        if not paths or commit.timestamp < since_ts:
            continue
        if len(commit.changes) > max_files:
            excluded_bulk += 1
            continue
        commits.append(
            Commit(
                sha=commit.sha,
                timestamp=commit.timestamp,
                author=commit.author,
                message=commit.message,
                files=tuple(sorted(paths)),
                co_authors=commit.co_authors,
                is_bot=commit.is_bot,
            )
        )
        if commit.is_bot:
            excluded_bot += 1
            continue
        for change in analysed:
            rows.add(commit.sha, commit.author, change)

    return History(
        since=since.isoformat(),
        until_sha=snapshot_sha,
        commits=tuple(sorted(commits, key=lambda c: (c.timestamp, c.sha))),
        churn=_churn(rows),
        renames=tuple(sorted(renames, key=lambda r: (r.sha, r.old_path))),
        excluded_bulk=excluded_bulk,
        excluded_bot=excluded_bot,
    )


class _Rows:
    """Column buffers for the per-file activity table."""

    __slots__ = ("added", "author", "deleted", "path", "sha")

    def __init__(self) -> None:
        self.sha: list[str] = []
        self.author: list[str] = []
        self.path: list[str] = []
        self.added: list[int] = []
        self.deleted: list[int] = []

    def add(self, sha: str, author: str, change: _Change) -> None:
        self.sha.append(sha)
        self.author.append(author)
        self.path.append(change.path)
        self.added.append(change.added)
        self.deleted.append(change.deleted)


def _churn(rows: _Rows) -> tuple[FileChurn, ...]:
    changes = pl.DataFrame(
        {
            "sha": rows.sha,
            "author": rows.author,
            "path": rows.path,
            "added": rows.added,
            "deleted": rows.deleted,
        },
        schema={
            "sha": pl.String,
            "author": pl.String,
            "path": pl.String,
            "added": pl.Int64,
            "deleted": pl.Int64,
        },
    )
    per_file = (
        changes.group_by("path")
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

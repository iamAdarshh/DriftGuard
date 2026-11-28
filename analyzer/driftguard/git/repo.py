"""Clone, pin snapshots, and read a snapshot's files straight from git objects.

No checkout is needed: both `head` and `pre_ai` are read with `git ls-tree` +
one `git cat-file --batch` call, so the working tree never matters.
"""

import calendar
from datetime import date, datetime
from typing import TYPE_CHECKING

from driftguard.git.run import GitError, git, git_text
from driftguard.model.types import Snapshot, SnapshotName

if TYPE_CHECKING:
    from collections.abc import Callable, Sequence
    from pathlib import Path

# Last commit before this date is the `pre_ai` snapshot (CHECK24 brief).
AI_CUTOFF = date(2025, 3, 1)


def ensure_clone(url: str, dest: Path, *, shallow_since: date, need: Sequence[str] = ()) -> Path:
    """Clone `url` into `dest` once (no checkout); fetch again if a pinned SHA is missing.

    Full blobs on purpose: `git log --numstat` needs file contents, and a
    `--filter=blob:none` clone would fetch every historical blob one by one.
    """
    if not (dest / ".git").exists() and not (dest / "HEAD").exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        git(
            None,
            "clone",
            "--no-checkout",
            f"--shallow-since={shallow_since.isoformat()}",
            url,
            str(dest),
        )
    missing = [sha for sha in need if not has_commit(dest, sha)]
    if missing:
        git(dest, "fetch", "--quiet", f"--shallow-since={shallow_since.isoformat()}", "origin")
        still = [sha for sha in missing if not has_commit(dest, sha)]
        if still:
            raise GitError(f"pinned commits not in {url} since {shallow_since}: {still}")
    return dest


def has_commit(repo: Path, sha: str) -> bool:
    try:
        git(repo, "cat-file", "-e", f"{sha}^{{commit}}")
    except GitError:
        return False
    return True


def resolve_commit(repo: Path, ref: str) -> str:
    return git_text(repo, "rev-parse", "--verify", f"{ref}^{{commit}}")


def snapshot(repo: Path, name: SnapshotName, ref: str) -> Snapshot:
    sha = resolve_commit(repo, ref)
    committed_at = git_text(repo, "show", "-s", "--format=%cI", sha)
    return Snapshot(name=name, sha=sha, committed_at=committed_at)


def last_commit_before(repo: Path, head: str, cutoff: date = AI_CUTOFF) -> str:
    """Last first-parent (mainline) commit of `head` committed before `cutoff`."""
    sha = git_text(
        repo, "rev-list", "-1", "--first-parent", f"--before={cutoff.isoformat()}T00:00:00Z", head
    )
    if not sha:
        raise GitError(f"no commit before {cutoff} reachable from {head}")
    return sha


def committed_date(snap: Snapshot) -> date:
    return datetime.fromisoformat(snap.committed_at).date()


def months_before(day: date, months: int) -> date:
    """Calendar months back, clamping the day (e.g. Mar 31 - 1 month = Feb 28/29)."""
    year, month0 = divmod(day.year * 12 + (day.month - 1) - months, 12)
    last_day = calendar.monthrange(year, month0 + 1)[1]
    return date(year, month0 + 1, min(day.day, last_day))


def list_files(repo: Path, sha: str, include: Callable[[str], bool]) -> list[tuple[str, str]]:
    """`(path, blob_oid)` of regular files at `sha` that pass `include`, sorted by path."""
    out = git(repo, "ls-tree", "-r", "-z", "--full-tree", sha)
    files: list[tuple[str, str]] = []
    for entry in out.split(b"\0"):
        if not entry:
            continue
        meta, _, raw_path = entry.partition(b"\t")
        mode, kind, oid = meta.split(b" ")
        path = raw_path.decode("utf-8", "replace")
        if kind == b"blob" and mode != b"120000" and include(path):  # skip symlinks
            files.append((path, oid.decode()))
    return sorted(files)


def read_blobs(repo: Path, oids: Sequence[str]) -> list[bytes]:
    """Contents of many blobs with one `git cat-file --batch` process, in input order."""
    if not oids:
        return []
    out = git(repo, "cat-file", "--batch", stdin="".join(f"{o}\n" for o in oids).encode())
    blobs: list[bytes] = []
    pos = 0
    for oid in oids:
        header_end = out.index(b"\n", pos)
        header = out[pos:header_end].split(b" ")
        if len(header) != 3 or header[1] != b"blob" or header[0].decode() != oid:
            raise GitError(f"unexpected cat-file header for {oid}: {out[pos:header_end]!r}")
        size = int(header[2])
        start = header_end + 1
        blobs.append(out[start : start + size])
        pos = start + size + 1  # content is followed by a newline
    return blobs


def snapshot_sources(
    repo: Path, sha: str, include: Callable[[str], bool]
) -> list[tuple[str, bytes]]:
    """`(path, bytes)` of every analysed file at `sha`: input for `parse_sources`."""
    files = list_files(repo, sha, include)
    blobs = read_blobs(repo, [oid for _, oid in files])
    return [(path, blob) for (path, _), blob in zip(files, blobs, strict=True)]

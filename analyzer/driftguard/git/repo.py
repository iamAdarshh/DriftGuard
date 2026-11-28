"""Clone, pin snapshots, and read a snapshot's files straight from git objects.

No checkout is needed: both `head` and `pre_ai` are read with `git ls-tree` +
one `git cat-file --batch` call, so the working tree never matters.
"""

import calendar
import posixpath
from datetime import UTC, date, datetime
from pathlib import Path
from typing import TYPE_CHECKING

from driftguard.git.run import GitError, git, git_text
from driftguard.model.types import Snapshot, SnapshotName

if TYPE_CHECKING:
    from collections.abc import Callable, Sequence

# Last commit before this date is the `pre_ai` snapshot (CHECK24 brief).
AI_CUTOFF = date(2025, 3, 1)


def ensure_clone(url: str, dest: Path, *, shallow_since: date, need: Sequence[str] = ()) -> Path:
    """Clone `url` into `dest` once (no checkout); fetch again if a pinned SHA is missing
    or the clone does not reach back to `shallow_since` (history would be cut short).

    Full blobs on purpose: `git log --numstat` needs file contents, and a
    `--filter=blob:none` clone would fetch every historical blob one by one.
    """
    since = f"--shallow-since={shallow_since.isoformat()}"
    if not (dest / ".git").exists() and not (dest / "HEAD").exists():
        dest.parent.mkdir(parents=True, exist_ok=True)
        git(None, "clone", "--no-checkout", since, url, str(dest))
        _record_depth(dest, shallow_since)
    elif _too_shallow(dest, shallow_since):
        git(dest, "fetch", "--quiet", since, "origin")
        _record_depth(dest, shallow_since)
    missing = [sha for sha in need if not has_commit(dest, sha)]
    if missing:
        git(dest, "fetch", "--quiet", since, "origin")
        still = [sha for sha in missing if not has_commit(dest, sha)]
        if still:
            raise GitError(f"pinned commits not in {url} since {shallow_since}: {still}")
    return dest


_DEPTH_MARKER = "driftguard-shallow-since"  # in the git dir: the date the clone reaches back to
_LEGACY_SLACK_DAYS = 31


def _too_shallow(repo: Path, since: date) -> bool:
    if git_text(repo, "rev-parse", "--is-shallow-repository") != "true":
        return False  # full history
    marker = _git_dir(repo) / _DEPTH_MARKER
    if marker.is_file():
        return date.fromisoformat(marker.read_text().strip()) > since
    # A clone without a marker: its oldest shallow boundary should be near `since`.
    boundaries = (_git_dir(repo) / "shallow").read_text().split()
    stamps = git_text(repo, "show", "-s", "--format=%ct", *boundaries).split()
    oldest = datetime.fromtimestamp(min(int(t) for t in stamps), UTC).date()
    return (oldest - since).days > _LEGACY_SLACK_DAYS


def _record_depth(repo: Path, since: date) -> None:
    marker = _git_dir(repo) / _DEPTH_MARKER
    if not marker.is_file() or date.fromisoformat(marker.read_text().strip()) > since:
        marker.write_text(f"{since.isoformat()}\n")


def _git_dir(repo: Path) -> Path:
    return Path(git_text(repo, "rev-parse", "--absolute-git-dir"))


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


def is_repo_path(path: str) -> bool:
    """A plain repo-relative POSIX path: no root, no `..`, no `.`, no control characters."""
    parts = path.split("/")
    return (
        bool(path)
        and not path.startswith("/")
        and all(p not in ("", ".", "..") for p in parts)
        and not any(ord(c) < 32 for c in path)
    )


def read_path(repo: Path, sha: str, path: str) -> bytes | None:
    """One file's bytes at `sha`, analysed or not (rule documents, baselines).

    None when the path is missing, is not a regular file, or is not a plain
    repo-relative path. Reads git objects, never the working tree.
    """
    if not is_repo_path(path):
        return None
    out = git(repo, "cat-file", "--batch", stdin=f"{sha}:{path}\n".encode())
    header_end = out.index(b"\n")
    header = out[:header_end].split(b" ")
    if len(header) != 3 or header[1] != b"blob":  # `<name> missing`, or a tree
        return None
    size = int(header[2])
    return out[header_end + 1 : header_end + 1 + size]


def snapshot_sources(
    repo: Path, sha: str, include: Callable[[str], bool]
) -> list[tuple[str, bytes]]:
    """`(path, bytes)` of every analysed file at `sha`: input for `parse_sources`."""
    files = list_files(repo, sha, include)
    blobs = read_blobs(repo, [oid for _, oid in files])
    return [(path, blob) for (path, _), blob in zip(files, blobs, strict=True)]


RENAME_SIMILARITY = 50  # git's default: any pair at least this similar is a rename
RENAME_SIMILARITY_SAME_NAME = 30  # moved files keeping their name may differ more
_RENAME_LIMIT = 100_000  # files compared for rename detection; git's default is far lower


def renamed_paths(
    repo: Path, old_sha: str, new_sha: str, include: Callable[[str], bool]
) -> dict[str, str]:
    """Old -> new path of analysed files renamed or moved between two snapshots, sorted.

    One tree diff with git's content-similarity rename detection. A pair counts at
    >= `RENAME_SIMILARITY`% similar content, or at >= `RENAME_SIMILARITY_SAME_NAME`%
    when the file name is unchanged: a small file moved to another package changes
    its `package` and `import` lines, which alone can drop it below 50%. Pairs of
    different names below 50% are left out (at that level they are mostly unrelated
    files). Unmatched files stay unmatched: nothing is paired by name alone.
    """
    out = git(
        repo,
        "diff",
        "--name-status",
        "-z",
        f"--find-renames={RENAME_SIMILARITY_SAME_NAME}%",
        f"-l{_RENAME_LIMIT}",
        old_sha,
        new_sha,
    ).decode("utf-8", "replace")
    fields = out.split("\0")
    renames: dict[str, str] = {}
    i = 0
    while i < len(fields) and fields[i]:
        status = fields[i]
        if status.startswith(("R", "C")):
            old, new = fields[i + 1], fields[i + 2]
            score = int(status[1:] or 0)
            same_name = posixpath.basename(old) == posixpath.basename(new)
            if (
                status.startswith("R")
                and include(old)
                and include(new)
                and (score >= RENAME_SIMILARITY or same_name)
            ):
                renames[old] = new
            i += 3
        else:
            i += 2
    return dict(sorted(renames.items()))

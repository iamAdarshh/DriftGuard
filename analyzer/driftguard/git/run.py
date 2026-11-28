"""Thin, typed wrapper around the git CLI (the only place we shell out to git)."""

import os
import subprocess
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from pathlib import Path

# Stable, non-interactive output regardless of the user's git config and locale.
_ENV = {
    **os.environ,
    "LC_ALL": "C",
    "GIT_TERMINAL_PROMPT": "0",
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_OPTIONAL_LOCKS": "0",
}
_STABLE_CONFIG = ("-c", "core.quotepath=off", "-c", "log.showSignature=false")


class GitError(RuntimeError):
    pass


def git(repo: Path | None, *args: str, stdin: bytes | None = None) -> bytes:
    cmd = ["git", *_STABLE_CONFIG, *args]
    proc = subprocess.run(cmd, cwd=repo, input=stdin, capture_output=True, env=_ENV, check=False)
    if proc.returncode != 0:
        detail = proc.stderr.decode("utf-8", "replace").strip()
        raise GitError(f"`git {' '.join(args)}` failed ({proc.returncode}): {detail}")
    return proc.stdout


def git_text(repo: Path | None, *args: str) -> str:
    return git(repo, *args).decode("utf-8", "replace").strip()

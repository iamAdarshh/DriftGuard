#!/usr/bin/env python3
"""Codex PostToolUse hook: format/lint files changed in the working tree. Never blocks.

Codex's apply_patch hook input doesn't carry a simple file path, so we ask git
which files changed (modified + untracked) and format only those.
"""
import subprocess
import sys
from pathlib import Path


def git_lines(*args: str) -> list[str]:
    r = subprocess.run(["git", *args], capture_output=True, text=True)
    return [l for l in r.stdout.splitlines() if l.strip()]


try:
    sys.stdin.read()  # consume hook payload
except Exception:
    pass

root = Path(git_lines("rev-parse", "--show-toplevel")[0]) if git_lines("rev-parse", "--show-toplevel") else Path.cwd()
changed = sorted(set(git_lines("diff", "--name-only")) | set(git_lines("ls-files", "--others", "--exclude-standard")))

py = [str(root / f) for f in changed if f.endswith(".py")]
web = [str(root / f) for f in changed if f.startswith("viewer/") and f.endswith((".ts", ".tsx", ".css", ".json", ".md"))]
ts = [f for f in web if f.endswith((".ts", ".tsx"))]

if py:
    subprocess.run(["uv", "run", "ruff", "format", *py], cwd=root, capture_output=True)
    subprocess.run(["uv", "run", "ruff", "check", "--fix", *py], cwd=root, capture_output=True)
if web:
    subprocess.run(["npx", "--prefix", "viewer", "prettier", "--write", *web], cwd=root, capture_output=True)
if ts:
    subprocess.run(["npx", "--prefix", "viewer", "eslint", "--fix", *ts], cwd=root, capture_output=True)

sys.exit(0)

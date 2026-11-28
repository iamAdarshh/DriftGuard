#!/usr/bin/env python3
"""PostToolUse hook: format/lint the file Claude just edited. Never blocks."""
import json
import subprocess
import sys
from pathlib import Path

try:
    data = json.load(sys.stdin)
except Exception:
    sys.exit(0)

path = (data.get("tool_input") or {}).get("file_path") or ""
if not path:
    sys.exit(0)

ROOT = Path(__file__).resolve().parents[2]
p = Path(path)
app = next((a for a in ("viewerv2", "viewer") if a in p.parts), None)
cmds: list[list[str]] = []
if p.suffix == ".py":
    cmds = [["uv", "run", "ruff", "format", str(p)], ["uv", "run", "ruff", "check", "--fix", str(p)]]
elif p.suffix in {".ts", ".tsx", ".css", ".json", ".md"} and app:
    cmds = [["npx", "--prefix", app, "prettier", "--write", str(p)]]
    if p.suffix in {".ts", ".tsx"}:
        cmds.append(["npx", "--prefix", app, "eslint", "--fix", str(p)])

# Run from the repo root so `--prefix viewer` and `uv run` resolve whatever the shell's cwd is.
for cmd in cmds:
    subprocess.run(cmd, capture_output=True, text=True, cwd=ROOT)

sys.exit(0)

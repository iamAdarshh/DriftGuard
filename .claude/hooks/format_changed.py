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

p = Path(path)
cmds: list[list[str]] = []
if p.suffix == ".py":
    cmds = [["uv", "run", "ruff", "format", str(p)], ["uv", "run", "ruff", "check", "--fix", str(p)]]
elif p.suffix in {".ts", ".tsx", ".css", ".json", ".md"} and "viewer" in p.parts:
    cmds = [["npx", "--prefix", "viewer", "prettier", "--write", str(p)]]
    if p.suffix in {".ts", ".tsx"}:
        cmds.append(["npx", "--prefix", "viewer", "eslint", "--fix", str(p)])

for cmd in cmds:
    subprocess.run(cmd, capture_output=True, text=True)

sys.exit(0)

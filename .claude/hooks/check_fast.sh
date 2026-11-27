#!/usr/bin/env bash
# Stop hook: before Claude finishes a turn, run the fast checks.
# On failure, exit 2 so Claude sees the errors and keeps working instead of declaring "done".
# Only runs if something changed in the working tree.
set -uo pipefail

if git diff --quiet && git diff --cached --quiet; then
  exit 0
fi

out=$(make check-fast 2>&1)
status=$?
if [ $status -ne 0 ]; then
  echo "make check-fast failed. Fix these before finishing:" >&2
  echo "$out" | tail -n 60 >&2
  exit 2
fi
exit 0

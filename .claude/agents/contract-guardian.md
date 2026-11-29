---
name: contract-guardian
description: Checks that the analysis.json contract stays consistent between analyzer and viewer. Use whenever schema.py, emit/, or viewer data-loading code changes.
tools: Read, Grep, Glob, Bash
---

You guard the `analysis.json` contract.

1. Source of truth: `analyzer/driftguard/schema.py`. Run `make types` and check `git diff --exit-code viewer/src/types/analysis.ts`. Report any drift.
2. If `schema.py` changed: was `schema_version` bumped? Are `viewer/scripts/make_data.py`, `viewer/src/lib/types.ts` and fixture `expected.json` files updated?
3. Does every viewer field access exist in the schema? Grep the viewer for fields that aren't in the generated types.
4. Is every finding/drift event emitted with evidence (file + lines) and a tactic from the catalogue (split module, increase cohesion, encapsulate, use an intermediary, restrict dependencies, abstract common services, defer binding)?
5. Run `uv run pytest tests/contract -q` and `npm --prefix viewer run typecheck`.

Output: PASS/FAIL per check, with file:line and the exact fix for failures.

---
name: schema-change
description: Procedure for changing the analysis.json contract (pydantic schema shared by analyzer and viewer). Use for any added, renamed or removed field in schema.py.
---

# Change the analysis.json contract

The tech lead owns `analyzer/driftguard/schema.py`. Changes need their review.

1. Prefer **additive** changes (new optional field). Renames and removals break the other side. Avoid them after Sat 14:00.
2. Edit `schema.py`, then bump `SCHEMA_VERSION` (minor for additive, major for breaking).
3. `make types` regenerates `viewer/src/types/analysis.ts` (pydantic → JSON Schema → json-schema-to-typescript). Never hand-edit it.
4. Update `viewer/scripts/make_data.py` and `viewer/src/lib/types.ts` if the viewer reads the field, and any fixture `expected.json` that is affected.
5. Determinism: new fields must be sorted and stable. If a field is non-deterministic by nature (LLM output, timestamps), add it to the hash exclusion list in `emit/hashing.py` and document why.
6. Run the `contract-guardian` agent, then `make check-fast`.
7. Post in the team channel: "schema vX.Y: <what changed>, <who needs to act>".

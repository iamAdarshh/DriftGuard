---
name: determinism-check
description: How to verify and debug determinism of DriftGuard output (byte-identical analysis.json across runs and machines, metamorphic stability). Use when hashes differ, before merging analyzer changes, or when preparing the stability numbers for the report.
---

# Determinism check

## Verify
- `make determinism REPO=<id>` runs the pipeline 3× with a cold parse cache and compares SHA-256 of `analysis.json` without `HASH_EXCLUDED` in `schema.py`: `generated_at`, `meta.timings`, `findings[].judgement`, `summary`, `ai_ledger`.
- Cross-machine: a second teammate runs the same command; compare the printed hash.
- Metamorphic: `make metamorphic REPO=<id>` applies reformat / comment insertion / private-method rename / path relocation and reports the top-10 Jaccard overlap (target ≥ 0.9) and whether drift classes changed.

## When hashes differ
1. `uv run driftguard diff-runs results/<id>/<sha>/run-1.json results/<id>/<sha>/run-2.json` shows the first differing JSON path.
2. Usual causes, by frequency:
   - unsorted list (set iteration, filesystem order, dict built from a set)
   - unseeded clustering or layout
   - float noise (round to 6 decimals; never compare floats for ties)
   - parallel workers returning in completion order
   - git output order (use explicit ordering flags)
   - absolute paths or a locale/timezone leaking into output
3. Fix at the source (sort where produced), add a regression fixture, re-run.

## Report numbers
`make corpus-run` writes `stability` (identical runs / runs) and `metamorphic_overlap` per repo into `results/summary.md`. These go into each report header.

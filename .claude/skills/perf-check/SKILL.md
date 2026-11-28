---
name: perf-check
description: How to measure and improve DriftGuard analyzer speed against the performance budget (profiling, per-stage timings, native replacements, Rust go/no-go). Use when a run feels slow, the benchmark CI job regresses, or before proposing a native/Rust rewrite.
---

# Performance check

## Budget
| Scenario | Target |
|---|---|
| Cold full analysis, laptop, no LLM | ≤ 3 min per 1M analysed lines (≈ 5 min for n8n) |
| Warm run (parse cache hit for unchanged files), any repo | ≤ 30 s |
| `pre_ai` snapshot reusing the file cache | ≤ 50% of cold |

## 1. Measure
- `make bench REPO=<id>` runs the pipeline cold and warm and prints `meta.timings` per stage (git / parse / model / analyse / drift / judge) plus peak memory.
- Compare with `results/bench/<id>.json` from the last checkpoint. CI fails if the smoke benchmark regresses by more than 30%.

## 2. Profile the slowest stage
- `uv run py-spy record -o profile.svg -- python -m driftguard analyze <id> --no-judge`
- In multiprocess runs use `py-spy record --subprocesses`.
- Look for: pure-Python loops over files × commits, repeated parsing of the same file, pydantic construction in hot loops, networkx calls on big graphs, per-commit subprocess calls.

## 3. Fix, in this order (cheapest first)
1. **Do less:** exclude paths earlier, cache by content hash, reuse the parse between snapshots.
2. **Batch:** a single `git log --numstat -M` pass instead of per-commit calls; one AST pass for entities, refs and complexity.
3. **Native libraries:** rustworkx instead of networkx, Polars instead of Python loops, msgspec/slots dataclasses instead of pydantic internally.
4. **Parallelise:** `ProcessPoolExecutor` over file batches (≈ 200–500 files per task), and **merge in sorted order**.
5. **Native engine (last resort):** a Rust stage via PyO3 + maturin in `/engine`, only if profiling shows parse/extract > 50% of runtime *and* the "never cut" list is done. Decide at the Sun 00:00 checkpoint.

## 4. Verify
- `make determinism REPO=<id>`: the output hash must be unchanged by any optimisation.
- Re-run `make bench` and record the before/after numbers in the PR description.

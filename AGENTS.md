# DriftGuard

Visualise and judge a codebase's maintainability (CHECK24 track, hackaTUM 2026).
Plan: [`docs/PLAN.md`](docs/PLAN.md) · decisions: [`docs/decisions.md`](docs/decisions.md) · stack and team: [`docs/TECH_STACK.md`](docs/TECH_STACK.md) · UI: [`docs/DESIGN.md`](docs/DESIGN.md).
This file is the single source of rules for Codex and Claude Code (`CLAUDE.md` imports it).

## Non-negotiables
1. **Stages 1–5 are deterministic.** Sort every emitted list; never emit from a `set`; seed any layout; round floats to 6 decimals. Only `generated_at`, `meta.timings` and the LLM outputs (`findings[].judgement`, `summary`, `ai_ledger`) are excluded from the determinism hash (`HASH_EXCLUDED` in `schema.py`).
2. **The LLM lives only in `analyzer/driftguard/judge/`.** It never creates, removes or reorders findings. Evidence packets in, validated JSON out, every call cached and logged in the AI ledger.
3. **`analysis.json` is a contract**, defined in `analyzer/driftguard/schema.py`. Change it only via the `schema-change` skill.
4. **Every finding needs evidence:** node ids + file + line range + pinned SHA, and one evidence label: project rule violated / structural observation / maintenance hypothesis.
5. **Tactics:** remedies use only the modifiability-tactics catalogue (Bass, Clements & Kazman), per the mapping in PLAN §4.3.
6. **Never guess references:** ambiguous stays ambiguous, unresolved is reported.
7. **Typed Python (pyright strict).** pydantic only at boundaries; hot-path data uses slots dataclasses / msgspec.
8. **Fast by design:** native libraries (tree-sitter, rustworkx, Polars, orjson), single-pass git log. Budget ≤ 3 min per 1M lines cold, ≤ 30 s warm.
9. **UI follows `docs/DESIGN.md`:** tokens and existing components only.

## Repo map
`analyzer/` Python package `driftguard` (git, parse, model, analyse, drift, judge, emit) · `viewer/` React app · `fixtures/` mini-repos + `expected.json` · `corpus/corpus.yaml` pinned repos · `results/` generated (gitignored) · `docs/` plan and design.

## Commands
- `make check-fast`: lint + types + fixture tests. **Run before saying a task is done.**
- `make check`: full suite incl. viewer and axe
- `make determinism REPO=<id>` · `make bench REPO=<id>` · `make corpus-run`
- `make types`: regenerate viewer types from the schema
- `make sync-agents`: regenerate `.claude/skills/` and `.codex/agents/` (never edit those copies directly)

## Definition of done
`make check-fast` green · new behaviour has a fixture or test · determinism unaffected · no budget regression on hot-path changes · schema changes regenerate types · UI changes pass axe and match DESIGN.md · reviewed by the CODEOWNER.

## Ownership
P1 Adarsh: git/parse/model, `schema.py`, performance · P2: analyse/drift/ranking · P3 Abdulla: viewer/design · P4 Anmol: fixtures/corpus/CI/judge.

## Working style
Small PRs (< 400 lines), rebase often. Checkpoints Sat 10:00 / 14:00 / 20:00, Sun 00:00 / 05:00. Code freeze Sun 07:00. If unsure whether something breaks a non-negotiable, ask the owner.

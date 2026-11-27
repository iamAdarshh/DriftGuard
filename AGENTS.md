# DriftGuard

Visualise and judge a codebase's maintainability (CHECK24 track, hackaTUM 2026).
Full plan: "DriftGuard – consolidated plan" (team project doc). This file holds the rules every session must follow, whether you use Codex or Claude Code.
`AGENTS.md` is the single source of truth. `CLAUDE.md` files just import it.

## Non-negotiables
1. **Stages 1–5 are deterministic.** No randomness, no wall-clock time, no unordered iteration in output.
   - Sort every list before emitting it (nodes by id, edges by (src, dst), findings by (rank, id)).
   - Never emit from a `set` or rely on `dict` insertion order coming from a set.
   - Any clustering or layout gets a fixed seed. Round floats to 6 decimals before emitting.
   - `generated_at`, `meta.timings`, `judgement` and `intent` are the only fields excluded from the determinism hash.
2. **The LLM lives only in `analyzer/driftguard/judge/`.** It never decides which findings exist or their order.
   It gets evidence packs, returns JSON, every cited line is validated, and every call is cached and written to the AI ledger.
3. **`analysis.json` is a contract.** The source of truth is `analyzer/driftguard/schema.py` (pydantic).
   To change it, use the `schema-change` skill (regenerate TS types, bump `schema_version`, update mocks).
4. **Vocabulary:** findings, fixes and drift events use only the modifiability-tactics catalogue
   (Bass, Clements & Kazman): split module, increase cohesion, encapsulate, use an intermediary,
   restrict dependencies, abstract common services, defer binding. Use no other external research material.
5. **Every finding needs evidence:** node ids + `file` + line range + pinned SHA. No evidence, no finding.
6. **Drift is judged by its effect**, not by the fact that it changed (healthy / neutral / erosion / needs_review).
7. **UI follows `docs/DESIGN.md`.** Use tokens and existing components; never hard-code colours, spacing or durations.
8. **Typed Python, pyright strict.** pydantic only at boundaries (contract, LLM output, config); hot-path data uses slots dataclasses / msgspec.
9. **Fast by design.** Heavy work in native libraries (tree-sitter, rustworkx, Polars, orjson). Single-pass git log. No PyDriller, lizard or networkx in the hot path. Budget: ~1M LOC cold ≤ 3 min, warm ≤ 20 s. See `analyzer/AGENTS.md`.

## Repo map
- `analyzer/`: Python package `driftguard` (CLI: `uv run driftguard analyze <repo-id>`)
  - `git/` clone, snapshots, churn, co-change, renames · `parse/` tree-sitter Java + TS · `model/` 3-level graph
  - `analyse/` detectors + ranking · `drift/` events + classification · `judge/` LLM · `emit/` JSON + report
- `viewer/`: Vite + React + TS + Tailwind + shadcn/ui. Reads `results/**/analysis.json`
- `fixtures/`: Tier 0 mini-repos, each with `expected.json`
- `corpus/corpus.yaml`: Tier 1 + Tier 2 repos with pinned SHAs
- `results/`: generated (gitignored, except the final delivery outputs)
- `docs/`: DESIGN.md, decisions (ADR-lite)

## Commands
- `make setup`: install everything (uv + npm)
- `make check-fast`: lint + types + fixture tests (< 30 s). **Run before saying a task is done.**
- `make check`: full test suite incl. viewer tests and axe
- `make determinism REPO=<id>`: run 3× and compare hashes
- `make corpus-run`: run all corpus repos → `results/summary.md`
- `make sync-agents`: mirror skills to `.claude/skills` and generate `.codex/agents/*.toml` from `.claude/agents/*.md` (CI checks they're in sync)
- `make types`: regenerate `viewer/src/types/analysis.ts` from the pydantic schema
- `make bench REPO=<id>`: cold + warm run with per-stage timings vs the budget

## Definition of done (every PR)
- [ ] `make check-fast` green; new behaviour has a fixture or test
- [ ] Determinism unaffected (`make determinism REPO=fixture-cycle` for analyzer changes)
- [ ] Hot-path change? `make bench` before/after in the PR; no budget regression
- [ ] Schema change? `make types` run + mocks updated + owner of the other side pinged
- [ ] UI change? loading/empty/error states, keyboard path, axe clean, matches DESIGN.md
- [ ] Reviewed by the folder's CODEOWNER

## Ownership (see .github/CODEOWNERS)
P1 parse/model/git + performance budget · P2 analyse/drift/ranking · P3 viewer/design · P4 corpus/fixtures/CI/judge. The tech lead owns `schema.py`.

## Agent tooling (same rules for Codex and Claude Code)
- **Skills** (source of truth: `.agents/skills/`; Codex reads them there, Claude Code via the `.claude/skills/` mirror):
  add-detector, schema-change, determinism-check, llm-judge, ui-component, corpus-add-repo, finding-copy, perf-check.
- **Review agents** (source of truth: `.claude/agents/*.md`, generated for Codex into `.codex/agents/*.toml`):
  determinism-auditor, contract-guardian, llm-usage-reviewer, ui-reviewer, fixture-writer, perf-reviewer.
  In Codex, ask explicitly: "use the determinism-auditor agent to review my diff".
- **Hooks** (both tools): format/lint after edits; on stop, `make check-fast` must pass or the agent keeps working.
- Never edit the generated copies (`.claude/skills/`, `.codex/agents/`); edit the source and run `make sync-agents`.

## Working style
- Small PRs (< 400 lines), trunk-based, rebase often. Integration checkpoints: Sat 10:00, 14:00, 20:00, Sun 05:00.
- When unsure whether something breaks a non-negotiable, stop and ask the owner. Don't improvise.
- Code freeze: Sun 07:00.

# DriftGuard: tech stack, team and quality setup

Companion to [`PLAN.md`](PLAN.md). Setup steps: [`../SETUP.md`](../SETUP.md). UI rules: [`DESIGN.md`](DESIGN.md).

---

## 1. Analyzer (Python)

**Typed Python now, a native engine only as a later improvement.** Most of the hot path already runs in native code through the libraries below. A second language would split a 4-person team for little gain. The `analysis.json` contract keeps any stage swappable later.

| Concern | Choice |
|---|---|
| Runtime / env | Python 3.15.2 + uv; exact pins in `analyzer/requirements.txt`, full tree in `analyzer/uv.lock` |
| CLI | Typer (`driftguard analyze / determinism / bench / corpus-run`) |
| Parsing + branch counts | py-tree-sitter with Java and TypeScript grammars (C); one AST pass per file |
| tsconfig (JSONC) | tolerant parser, e.g. `pyjson5` (to be pinned) |
| Git history | git CLI, single-pass `git log --numstat -M`; `rev-list` for snapshots. No PyDriller |
| Graph | rustworkx (Rust): SCC, shortest paths, centrality. networkx only in tests/prototypes |
| Aggregation | Polars (Rust) |
| Hot-path data | `@dataclass(slots=True, frozen=True)` / `msgspec.Struct` |
| Boundaries | pydantic v2: `analysis.json` contract, LLM output, config; JSON Schema → TypeScript types |
| Output | orjson with sorted keys |
| Parallelism | `ProcessPoolExecutor` over file batches, merged in sorted order |
| LLM | thin typed client for the CHECK24 gateway + SQLite cache (temperature 0, ledger) |
| Quality | ruff, pyright strict, pytest + snapshot tests, py-spy for profiling |

**Performance budget:** ≤ 3 min per 1M analysed lines from cold, ≤ 30 s warm. Per-stage timings go in `meta.timings` (excluded from the determinism hash).
**Analysis setup (Iva):** the four deterministic detectors, evidence validation and ranking use the locked analyzer environment; no extra package, service, database or API key is needed. Documented-rule text is read from the pinned repository snapshot alongside source and build config files.
**Native engine (stretch):** a Rust stage via PyO3 + maturin in `/engine`, only if profiling shows parse/extract > 50% of runtime and the "never cut" list is done. It must produce byte-identical output. Go/no-go at the Sun 00:00 checkpoint.

## 2. Viewer (TypeScript)

| Concern | Choice |
|---|---|
| App | Vite + React + TypeScript (strict), static build |
| Styling / components | Tailwind with tokens from DESIGN.md; shadcn/ui (Radix) + lucide icons |
| Graph | Cytoscape.js (compound nodes for drill-down), positions precomputed by the analyzer |
| Code viewer | Shiki, read-only with line highlighting |
| State | URL (repo, SHA, finding ID, drill-down path) + Zustand |
| Motion / search | Motion with reduced-motion support; cmdk (⌘K) |
| Tests | Vitest + Testing Library; Playwright + @axe-core/playwright |
| Hosting | static, with precomputed JSON (e.g. Cloudflare Pages) |

## 3. Repo layout
```
analyzer/   Python package driftguard (git, parse, model, analyse, drift, judge, emit)
viewer/     React app
fixtures/   mini-repos + expected.json
corpus/     corpus.yaml (delivery + robustness repos, pinned SHAs, module-group maps)
results/    generated (gitignored except final deliveries)
docs/       PLAN.md, decisions.md, TECH_STACK.md, DESIGN.md
```

---

## 4. Team ownership

| Role | Owns | Also responsible for |
|---|---|---|
| **Adarsh** | `git/`, `parse/`, `model/`, `schema.py` | Resolver coverage, snapshots + rename matching, layout precompute, performance budget, n8n early run |
| **Iva** | `analyse/`, `drift/`, ranking config | Detectors, documented-rule detector, tactic mapping, ranking, bonus comparison |
| **Abdulla** | `viewer/`, `DESIGN.md` | UI quality, demo flow, report page; reviewer in the actionability test |
| **Anmol** | `fixtures/`, `corpus/`, `judge/`, `.github/` | CI, robustness corpus, test materials, LLM judge + ledger, bonus case study; reviewer in the actionability test |

**Working agreements:** trunk-based, small PRs (< 400 lines), one CODEOWNER review, green CI. Checkpoints Sat 10:00 / 14:00 / 20:00, Sun 00:00 / 05:00. Code freeze Sun 07:00. Decisions go into `docs/decisions.md`.

---

## 5. Agent tooling (Codex ×3, Claude Code ×1)

One source of truth for both tools:
| What | Edit here | Codex reads | Claude Code reads |
|---|---|---|---|
| Rules | `AGENTS.md` (root, `analyzer/`, `viewer/`) | `AGENTS.md` | `CLAUDE.md` → `@AGENTS.md` |
| Skills | `.agents/skills/` | `.agents/skills/` | `.claude/skills/` (generated) |
| Review agents | `.claude/agents/*.md` | `.codex/agents/*.toml` (generated) | `.claude/agents/` |
| Hooks | — | `.codex/hooks.json` | `.claude/settings.json` |

- **Skills:** add-detector, schema-change, determinism-check, llm-judge, ui-component, corpus-add-repo, finding-copy, perf-check (+ impeccable and design-taste-frontend for UI).
- **Review agents:** determinism-auditor, perf-reviewer, contract-guardian, llm-usage-reviewer, ui-reviewer, fixture-writer.
- **Hooks:** format/lint after edits; `make check-fast` before the agent stops.
- `make sync-agents` regenerates the copies, and `make check-agents` (CI) fails if they drift.

## 6. CI
agent-config sync · analyzer (ruff, pyright strict, tests, determinism on fixtures, benchmark smoke test) · contract (regenerated TS types must match) · viewer (lint, types, tests, Playwright + axe).

---

## 7. UI plan (Abdulla)

**Screens:** repos overview → repo overview (verdicts + Top 5 + module map) → explore (drill-down, breadcrumbs, list/table twin) → finding detail (facts → interpretation → action → graph → source) → bonus before/after → report (print-friendly, methods, coverage, AI ledger).

| Quality | Rule | Check |
|---|---|---|
| Clarity & hierarchy | One primary message per view; Top 5 first; size and weight before colour | `ui-reviewer`, 5-second test |
| Consistency | Tokens only; shadcn primitives; one icon set; fixed semantics for labels and severity | Lint against raw hex/px; `ui-reviewer` |
| Accessibility | WCAG 2.2 AA; full keyboard; visible focus; status never by colour alone; every graph has a list twin | Playwright + axe in CI; manual keyboard run |
| Usability | Modules < 2 min; finding → source ≤ 3 interactions; deep links | Newcomer test (PLAN §7) |
| Immediate feedback | Hover/selected/focus states; < 100 ms local actions; skeletons; helpful empty states | Playwright flows |
| Motion | Purposeful, token durations, reduced-motion = jump cuts | Reduced-motion run |
| Responsiveness | Desktop first + 1366×768 projector; lists instead of graph on phones | Screenshots at 3 sizes |
| Trust | Measured facts and LLM text visibly separated; evidence labels on every card | Report review |

**Process:** Fri night shape DESIGN.md tokens (`impeccable`) · Sat 10:00 tokens frozen · Sat 18:00 audit (`impeccable` + `ui-reviewer` + axe) · Sat ~21:00 newcomer/hallway test → fix top 3 · Sun 04–06 polish + projector check.

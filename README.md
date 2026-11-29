# DriftGuard

**Visualise and judge a codebase's maintainability.** DriftGuard turns a Java or TypeScript repository into an interactive architecture map and a short, ranked maintainability report. Every finding links back to the exact files and lines that support it.

Built at **hackaTUM 2026** for the CHECK24 challenge *"Visualise and judge a codebase"*. The question behind it: with AI-assisted pull requests up sharply, is a project getting better or worse, and how would anyone know?

> A developer opening an unfamiliar repository should understand its main modules within two minutes and be able to follow any finding to the source that supports it.

## What it does

- **Architecture map:** 10–25 named module groups with dependency arrows. You can drill down group → module → package → class, and the layout is precomputed so it looks the same every time.
- **Ranked findings, at most 5 on the first screen:** dependency cycles, maintenance hotspots, violations of a project's own documented rules, and oversized components that a lot of code depends on. Each finding carries its evidence (node ids, file, line range, pinned commit) and a remedy from the modifiability-tactics catalogue (Bass, Clements & Kazman).
- **Deterministic core:** parsing, resolution, modelling, analysis and ranking involve no LLM and give byte-identical output across runs, machines and worker counts.
- **The LLM sits on top, not underneath:** it judges at most 5 findings and writes one summary per repo. It never creates, removes or reorders findings. Every call is cached and listed in the report with its cost.
- **Before/after AI (bonus):** re-runs the same analysis on the last commit before March 2025 and compares the architecture's drift.

## Repositories analysed

| Repository | Languages | Size (analysed lines) | Resolver coverage |
|---|---|---|---|
| [ls1intum/Artemis](https://github.com/ls1intum/Artemis) | Java + Angular | 549k | Java 99.8% · TS 100% |
| [keycloak/keycloak](https://github.com/keycloak/keycloak) | Java + TypeScript | 489k | Java 99.8% · TS 99.9% |
| [n8n-io/n8n](https://github.com/n8n-io/n8n) | TypeScript (pnpm workspace) | 1.97M | TS 99.8% |

Snapshots are pinned in [`corpus/corpus.yaml`](corpus/corpus.yaml). Coverage = resolved / (resolved + ambiguous + unresolved), with external libraries left out. The targets are Java ≥ 95% and TypeScript ≥ 90%. References are never guessed: an ambiguous reference stays ambiguous and an unresolved one is reported.

## How it works

```
Repository ─▶ Parse ─▶ Model ─▶ Analyse ─▶ Rank ─▶ LLM judge ─▶ Report + map
  git log      tree-sitter   4-level      detectors   D8       evidence in,      analysis.json
  12 months    Java/TS/Vue   graph,       (cycles,             validated JSON    references.json
  one pass     2-pass        roles,       hotspots,            out             → React viewer
               resolver      layout       rules, size)
└──────────────────── deterministic ───────────────────┘
```

| Stage | What happens |
|---|---|
| **Repository** | Pinned snapshot plus 12 months of history in a single `git log --numstat -M` pass. Renames are followed; bot and bulk commits (> 50 files) are reported but left out of activity. |
| **Parse** | Pass 1 indexes every file in parallel with tree-sitter and caches it by content hash. Pass 2 resolves references: JLS lookup for Java; tsconfig `paths`/`extends`, workspace packages, `exports`, build output → source and barrel files for TypeScript. |
| **Model** | Modules come from build manifests and feature folders. The graph has four levels (group → module → package → class), and each arrow keeps its distinct source-file count and evidence. Layer roles come from Spring annotations and n8n file naming. The overview layout is integer-based and seed-free. |
| **Analyse / rank** | Detectors produce findings with evidence. Ranking puts verified rule breaches first, then the average of the change-activity and structural-exposure percentiles. |
| **Judge / explain** | An LLM interprets the top findings within a fixed budget, from evidence packets only. |

**Speed** (budget ≤ 3 min per 1M lines cold, ≤ 30 s warm):

| Repo | Cold | Warm |
|---|---|---|
| n8n (1.97M lines) | 13 s | 10 s |
| Artemis (549k lines) | 13 s | 11 s |

## Quick start

Requires [uv](https://docs.astral.sh/uv/), git, and Node (LTS, for the viewer).

```bash
uv sync --project analyzer                 # Python 3.15.2 env in analyzer/.venv
cd analyzer
uv run driftguard analyze keycloak         # → results/keycloak/<sha>/analysis.json + references.json
uv run driftguard analyze n8n --snapshot pre_ai   # last commit before March 2025
```

The first run clones the repository into `.cache/repos/` (gitignored). Later runs reuse the clone and the parse cache.

### Viewer and optional AI onboarding

From the repository root, build the viewer data after running the analyzer, then start the viewer:

```bash
npm ci --prefix viewer
npm --prefix viewer run data
npm --prefix viewer run dev -- --host 127.0.0.1 --strictPort
```

Open [the viewer](http://127.0.0.1:5174/). To enable **Customize with AI**, start the local service in a second terminal:

```bash
uv run --project analyzer driftguard onboarding-serve
```

It needs the LLM setup below. Choose a pinned repository, review the guidance, and select **Run with profile**. The guidance is used for AI judgements and the report summary. The analysis, evidence, and ranking use the standard corpus config. Customized reports are stored under `results/onboarding/` and served locally. You can open the existing reports directly without starting the service.

### LLM setup (optional)

The analysis, findings and ranking never need an LLM. Only the AI parts do: `analyze --judge`, `explain-serve` and **Customize with AI**. The gateway address and models are already configured in the code (`analyzer/driftguard/judge/check24.py`). Each machine supplies two things:

1. **A CHECK24 key** ([get one](https://hackatum.check24.de/llm)), in a private `.env` in the repository root:

   ```bash
   cp .env.example .env && chmod 600 .env   # then set LLM_API_KEY in .env
   ```

   The judge reads the key from the first of these that is set: `LLM_API_KEY` in the shell, then `.env` (refused unless mode 0600), then `~/.config/driftguard/check24.key` (mode 0600). `.env` is gitignored; never commit a key. For CI, use a GitHub Actions secret.
2. **The Codex CLI** on your `PATH` (`npm install -g @openai/codex`). The judge sends each request through it, with your own Codex config ignored.

The default model is `gpt-6-luna`. Use `export DRIFTGUARD_JUDGE_MODEL=gpt-6-sol` in the shell to pick the other one; this variable is not read from `.env`. Every call is cached in `.cache/` and logged in the report's AI ledger.

| Command | Purpose |
|---|---|
| `make check-fast` | Lint, type check and tests. Run before every PR. |
| `make bench REPO=n8n` | Cold and warm timings against the budget |
| `make determinism REPO=keycloak` | 3 runs (empty caches, different worker counts) must hash identically |
| `make determinism-fixtures` | Same, for every fixture in `fixtures/` |
| `make corpus-run` | Analyse every delivery repository |
| `make types` | Regenerate the viewer's TypeScript types from the schema |

## Repository layout

| Path | Contents |
|---|---|
| `analyzer/` | Python package `driftguard`: `git/`, `parse/`, `model/`, `analyse/`, `judge/`, `emit/`, `schema.py` (the `analysis.json` contract) |
| `viewer/` | React viewer with repository reports, drift and optional AI onboarding |
| `corpus/corpus.yaml` | Pinned repositories, excludes and module-group maps |
| `fixtures/` | Mini-repos with `expected.json` for detector and resolver tests |
| `docs/` | [Plan](docs/PLAN.md) · [decisions](docs/decisions.md) · [tech stack](docs/TECH_STACK.md) · [design](docs/DESIGN.md) |
| `results/` | Generated output (gitignored) |

## Status

The analyzer pipeline (git → parse → resolve → model → emit) runs end to end on all three repositories. Detectors and ranking, the viewer, and the LLM judge are in progress. See the [plan](docs/PLAN.md) for the delivery order.

## Team

| Name | Area |
|---|---|
| **Adarsh** | git history, parsing and resolution, graph model, `schema.py`, performance |
| **Iva** | detectors, ranking, drift analysis |
| **Abdulla** | viewer and design |
| **Anmol** | corpus, fixtures, CI, LLM judge |

Contributor rules (for people and coding agents) are in [`AGENTS.md`](AGENTS.md). Tool setup is in [`SETUP.md`](SETUP.md).

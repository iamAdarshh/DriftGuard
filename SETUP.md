# DriftGuard setup kit (Codex + Claude Code)

The team uses **Codex (3 people)** and **Claude Code (1 person)**. Both read the **same rules, skills and review agents** from one source:

| What | Source of truth (edit here) | Codex reads | Claude Code reads |
|---|---|---|---|
| Rules | `AGENTS.md` (root, `analyzer/`, `viewer/`) | `AGENTS.md` | `CLAUDE.md` → `@AGENTS.md` import |
| Skills | `.agents/skills/<name>/SKILL.md` | `.agents/skills/` | `.claude/skills/` (generated mirror) |
| Review agents | `.claude/agents/<name>.md` | `.codex/agents/<name>.toml` (generated) | `.claude/agents/` |
| Hooks | — | `.codex/hooks.json` | `.claude/settings.json` |
| Project config | — | `.codex/config.toml` | `.claude/settings.json` |

After editing a skill or agent: run **`make sync-agents`**. CI (`make check-agents`) fails if the generated copies are out of sync. Never edit `.claude/skills/` or `.codex/agents/` directly.

---

## 1. Tech lead, once (≈ 15 min)
1. Create the repo and copy this kit into the root (including the hidden `.agents/`, `.claude/`, `.codex/`, `.github/` folders).
2. Replace `@p1..@p4/@lead` in `.github/CODEOWNERS`. Protect `main`: PR + CI + 1 CODEOWNER review.
3. `.gitignore`: `results/`, `.cache/`, `node_modules/`, `.venv/`, `.env*`, `.claude/settings.local.json`.
4. `chmod +x .claude/hooks/* .codex/hooks/* scripts/*`
5. **Design skills**, installed into the repo so both tools and all four people get the same version. They're third-party, so **read each SKILL.md before committing**.
   - Impeccable (Paul Bakaus): `npx skills add pbakaus/impeccable`. When asked, choose the project scope and both Codex and Claude Code, or install once and copy the folder into `.agents/skills/impeccable/`.
   - Taste (Leonxlnx): `npx skills add https://github.com/Leonxlnx/taste-skill --skill "design-taste-frontend"`, same scope rule.
   - Make sure both end up in **`.agents/skills/`**, then run `make sync-agents` so Claude Code gets the mirror. Commit.
6. `make sync-agents && make check-agents`, then commit.

## 2. Everyone using Codex (3 people)
1. Install/update the Codex CLI and sign in.
2. Open Codex in the repo root and **trust the project** when prompted. Codex ignores the project `.codex/` folder (config, hooks) in untrusted projects.
3. Run **`/hooks`** and **review + trust** the two project hooks (format after edits, `make check-fast` on stop). Codex skips new or changed hooks until they're trusted. Re-check after anyone changes `hooks.json`.
4. Check that skills load: ask "which repo skills are available?" You should see add-detector, schema-change, determinism-check, llm-judge, ui-component, corpus-add-repo, finding-copy, perf-check, plus impeccable and design-taste-frontend.
5. Review agents only run when you ask for them explicitly, e.g. *"Use the determinism-auditor agent to review my diff against main."* Use `/agent` to watch or switch between agent threads.
6. Optional: Playwright MCP for UI checks (Abdulla), via `codex mcp add playwright -- npx -y @playwright/mcp@latest` (or the equivalent `[mcp_servers]` entry in your `~/.codex/config.toml`).
7. Personal settings (model, reasoning effort) go in `~/.codex/config.toml`, never in the repo.
8. **Windows note:** Codex hooks don't run on Windows. On Windows, run `make check-fast` manually before every commit (CI catches it anyway).

## 3. Using Claude Code (1 person)
1. Open Claude Code in the repo. `CLAUDE.md` imports `AGENTS.md` automatically.
2. Check `/agents` (6 review agents) and `/hooks` (format after edit, `make check-fast` on stop).
3. Playwright MCP: `claude mcp add playwright -- npx -y @playwright/mcp@latest`
4. Personal tweaks go in `.claude/settings.local.json` (gitignored).

## 4. Python environment (everyone running the analyzer)
The analyzer uses **Python 3.15.2**, with packages pinned in `analyzer/requirements.txt`. The virtual env lives in `analyzer/.venv` (gitignored). Only the analyzer uses Python: the viewer is Node, and the repo scripts need only the standard library.
```
uv sync --project analyzer        # from the repo root: creates analyzer/.venv on 3.15.2 and installs everything
cd analyzer && uv run driftguard --help
```
`analyzer/pyproject.toml` reads its dependencies from `requirements.txt`, and `analyzer/uv.lock` pins the full tree. `analyzer/.python-version` makes uv pick 3.15.2.
To add or upgrade a package, pin the exact version in `requirements.txt` and tell the team. Different versions can change the output and break the determinism check.

## 5. Profiling tool (Adarsh, and anyone touching the hot path)
`uv tool install py-spy` (on macOS it may need `sudo` to attach to processes).

---

## How the guardrails work (same for both tools)
- **After every edit:** the changed files are formatted and linted (ruff / prettier / eslint).
- **When the agent tries to finish:** if files changed, `make check-fast` runs (agent-config sync, ruff, pyright strict, fixture tests, viewer typecheck). On failure the agent is told to keep fixing instead of stopping.
- **In CI:** agent-config sync, analyzer checks + determinism on fixtures + benchmark smoke test, contract (TS types), viewer (lint, types, tests, Playwright + axe).
- **Review agents** to ask for before merging:

| Change | Ask for |
|---|---|
| Anything in `analyzer/` | `determinism-auditor` |
| `git/`, `parse/`, `model/`, `analyse/` | `perf-reviewer` |
| Schema / `emit/` / viewer data loading | `contract-guardian` |
| Anything touching the LLM | `llm-usage-reviewer` |
| Visible UI | `ui-reviewer` |
| New detector / drift rule / bug | `fixture-writer` |

If the stop hook gets in the way during a quick spike, turn it off locally (Codex: don't trust it / untrust it in `/hooks`; Claude: `.claude/settings.local.json`), but never skip `make check-fast` before pushing.

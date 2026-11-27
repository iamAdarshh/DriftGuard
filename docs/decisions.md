# DriftGuard: decisions log

Decisions from reviewing Anmol's implementation plan, one concern at a time. Base plan: Anmol's "DriftGuard implementation plan" (repos: Artemis `d8fc4519563d`, Keycloak `f291cdda9895`, n8n `71e12b4b1283`).
Roles: **P1 Adarsh** (parse/model/git + performance) · **P2** (analysis/ranking) · **P3 Abdulla** (viewer) · **P4 Anmol** (corpus/fixtures/CI/judge).

Format: what was decided, why, who acts.

---

## D1: Parser and resolver scope (P1), Sat 28 Nov 00:48

**Why:** correct arrows depend on resolving TypeScript aliases and workspace packages.
- Artemis: root `tsconfig.json` `paths` has `app/*`, `src/*`, `@tumaet/ui-angular`.
- n8n: `packages/frontend/editor-ui/tsconfig.json` `extends` a workspace-package config (`@n8n/typescript-config/...`) and maps `@/*` and many `@n8n/...` packages to source directories.

**Scope**
| Priority | Java | TypeScript |
|---|---|---|
| Must (by Sat 14:00) | Explicit imports, same-package types, wildcard imports, static imports, nested types | Relative imports (.ts/.tsx/.d.ts/index), tsconfig `paths`/`baseUrl` with full `extends` chain (incl. workspace-package configs), nearest tsconfig per file, workspace packages (`exports`/`main`/`types`), barrel files (`export *` / `export {X} from`, max depth 5, loop-guarded), type-only flag |
| Should | Fully qualified names in code | `export * as ns`, default re-exports, literal `import('…')` marked `dynamic` (Angular lazy routes) |
| Won't (reported, never guessed) | Reflection, Spring string config, generated code | Computed dynamic imports, `require(variable)`, module augmentation. `node_modules` = external |

**Design**
- **Pass 1, index** (parallel per file, cached by content hash): declarations, exports/re-exports, raw import specifiers.
- **Pass 2, resolve** (single process, dictionary lookups): `paths` (longest prefix) → `baseUrl` → relative → workspace package → external.
- **Per reference:** source, target, kind (`import`/`type_ref`/`static_import`/`reexport`/`dynamic`), `type_only`, status (`resolved`/`external`/`ambiguous`/`unresolved`/`parse_error`), barrel chain, file + line evidence.
- **Ambiguous stays ambiguous** (candidates listed). It's never guessed, which keeps runs deterministic.
- tsconfig is JSONC, so it needs a tolerant parser (one new pinned dependency, e.g. `pyjson5`, or a small comment stripper).
- **Coverage per module** = resolved / (resolved + ambiguous + unresolved), external excluded. Targets: Java ≥ 95%, TypeScript ≥ 90%. Shown per module in the viewer.

**Fallback:** if barrel resolution slips, references stop at the barrel with a `via_barrel` flag. Module-level arrows stay correct. Only class-level precision drops.

**Tests**
- **Fixtures** (P4 with `fixture-writer`): java-wildcard, java-static, ts-paths-extends, ts-barrel (2 levels + loop), ts-workspace-exports, ts-type-only, ts-dynamic-import, unresolved, external.
- **Real spot checks:**
  - Keycloak `services/.../vault/FilesKeystoreVaultProviderFactory.java`: import on **line 9**, use on **line 26** (the original plan said 25; line 25 is `@Override`) → `services` → `server-spi`
  - one Artemis `app/...` import
  - one n8n `@/...` and one `@n8n/...` import
  - ~20 random references per language, checked by hand

**P1 timeline:** now → ~04:00 index + Java resolver · Sat 08–12 TS core (relative, paths + extends, workspaces) · 12–14 barrels, dynamic imports, coverage · 14:00 checkpoint: all three repos.

---

## D2: Handling n8n's size (~1.7M TS lines), Sat 28 Nov 00:51

**Why:** n8n is ~1.7× the 1M-line budget, has the hardest TS resolution, and its pnpm workspace (`packages/*`, `packages/@n8n/*`, `packages/frontend/**`, `packages/modules/**`, `packages/extensions/**`, `packages/quality/**`, `scripts/experimental/*`) yields far more than the 10–25 boxes a newcomer can take in. `packages/nodes-base` (integration nodes) likely dominates size and hotspots.

**Decisions**
1. **Size-scaled budget:** ≤ 3 min per 1M analysed lines cold (≈ 5 min for n8n), ≤ 30 s warm for any repo. The report shows lines analysed per second. (P1)
2. **Exclude non-product workspaces**, disclosed in the report's methods section: `packages/quality/**`, `scripts/experimental/*`, plus tests, fixtures and generated files (same filters as the eligibility cloc count). `packages/extensions/**` stays unless it turns out to be samples. (P1)
3. **Fixed module-group map per repo** in `corpus.yaml` for the overview. n8n, roughly: core · workflow · cli/server · editor-ui · design-system/frontend libs · `@n8n` backend libs · modules · nodes-base · extensions · other. Drill-down opens the real packages. Groups come from build manifests plus explicit mappings, so they're deterministic. (P1, reviewed by P3 for readability)
4. **`nodes-base` as one collapsed group** with a node count. **Top-5 variety rule:** at most 2 of the Top 5 from the same group. (P2 to confirm)
5. **Run n8n first:** pass-1 indexing on n8n before the resolver is finished, to measure time and memory early. (P1)
6. **Backup repo:** by Sat 10:00, P4 pre-verifies one backup TypeScript repo (2+ years, 300k+ lines, same cloc filters). Switch if n8n can't produce a correct report by the 14:00 checkpoint. (P4)
7. **Memory guard:** stream and cache the index per file. Never keep all syntax trees in memory, only the compact index. (P1)

**Extra work:** P1 ≈ 1 h (exclude list, group map, early timing run) · P4 ≈ 30 min (backup repo) · P2 one ranking setting.

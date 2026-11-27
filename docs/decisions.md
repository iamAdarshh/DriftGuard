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

---

## D3: Every repo gets project-rule and structural findings, Sat 28 Nov 00:53

**Why:** Artemis's EntityManager rule only covers Artemis. Keycloak and n8n would otherwise get only cycles and hotspots, and their Top 5 could be five hotspots. Rules the project wrote down itself are the strongest evidence ("project rule violated").

**Findings from checking the repos**
- **n8n** (root `AGENTS.md` at the pinned SHA): TypeORM (`@n8n/typeorm`) must stay in the persistence layer. Only `@n8n/db` and backend persistence adapters may import it. Services, controllers, handlers, commands and factories must not import it, including subpaths. Tests, migrations and helper-only adapters are exempt. New violations fail CI via the `typeorm-persistence-boundary` code-health rule, and existing ones sit in a baseline that may only shrink.
- **Keycloak:** no comparable internal rule found. `server-spi-private` is a private API for *external* extensions; Keycloak's own modules use it legitimately, so it must not be flagged.

**Decisions**
1. **n8n project rule:** the TypeORM persistence boundary, checked on resolved imports. Roles come from n8n file naming (`*.service.ts`, `*.controller.ts`, `*.handler.ts`, `*.command.ts`, factories). Exemptions as documented. Tactic: **use an intermediary** (go through `@n8n/db` repositories). Artemis's EntityManager rule gets the same tactic label. (P2)
2. **Baselined violations:** compare our detections with n8n's baseline file, which gives a precision/recall check on real ground truth. Label matches as "project rule violated (known, baselined by maintainers)", not as new discoveries. The baseline size and its shrink over time can feed the bonus. (P2 + P4)
3. **Generic structural check for all three repos:** an oversized, highly depended-on component (size and incoming references both in the repo's top percentiles). Label "structural observation", tactic **split module / increase cohesion**. Together with the D2 variety rule, this keeps any Top 5 from being only hotspots. (P2)
4. **Keycloak rule search:** P4 spends at most 20 minutes on contributor docs, ArchUnit tests and enforcer configs. If a written internal rule exists, add it. Otherwise the report says plainly that no documented rule was found, and Keycloak relies on cycles, hotspots and the structural check. (P4)
5. **One shared documented-rule detector:** rule text + source link (at the pinned SHA), applicable roles, forbidden targets, exemptions, one violating and one conforming fixture. Artemis and n8n are configuration, not separate code. (P2, fixtures by P4)

**Dependencies on P1:** file roles and resolved import targets, already covered by D1.

**Effort:** P2 ≈ 2–3 h (shared rule detector + structural check) · P4 ≈ 1 h (fixtures for both rules + Keycloak search).

---

## D4: Fixed tactic mapping per finding type, Sat 28 Nov 00:55

**Why:** with only a few detectors, the modifiability-tactics catalogue would almost vanish. D3 already attached tactics to documented rules and the structural check. This fixes the rest, and suggests a tactic only where the evidence supports it.

**Mapping (deterministic, in config)**
| Finding | Evidence label | Suggested tactic | Only when |
|---|---|---|---|
| Documented rule broken (Artemis EntityManager, n8n TypeORM) | project rule violated | **Use an intermediary** | Always: the rule names the intermediary (repository / `@n8n/db`) |
| Dependency cycle | structural observation | **Restrict dependencies** (break the weakest edge); alternatively **abstract common services** (dependency inversion via an interface) | "Restrict dependencies" always. The alternative only when the witness edge points at one concrete class |
| Oversized, highly depended-on component | structural observation | **Split module** or **increase cohesion** | "Split module" always. "Increase cohesion" only if the LLM judge confirms mixed responsibilities with cited lines |
| Hotspot | maintenance hypothesis | **None by default**. "Increase cohesion" only if the branch-heavy method also sits in an oversized component | Otherwise the card says "inspect first" with no tactic. Frequent change alone doesn't prove a design problem |

**LLM constraint:** per finding, the judge receives only the tactics allowed above, plus `none` and `insufficient_evidence`. It may reject a tactic but never introduce one. The validator rejects anything outside the allowed set.

**Effort:** P2 ≈ 30 min (config table + validator check) · P4: one line in the judge prompt.

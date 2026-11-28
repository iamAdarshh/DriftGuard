# DriftGuard: decisions log

Decisions from reviewing the implementation plan, one concern at a time. All of them are merged into [`PLAN.md`](PLAN.md); this log keeps the rationale (repos: Artemis `d8fc4519563d`, Keycloak `f291cdda9895`, n8n `71e12b4b1283`).
Roles: **Adarsh** (parse/model/git + performance) · **Iva** (analysis/ranking) · **Abdulla** (viewer) · **Anmol** (corpus/fixtures/CI/judge).

Format: what was decided, why, who acts.

---

## D1: Parser and resolver scope (Adarsh), Sat 28 Nov 00:48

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
- **Fixtures** (Anmol with `fixture-writer`): java-wildcard, java-static, ts-paths-extends, ts-barrel (2 levels + loop), ts-workspace-exports, ts-type-only, ts-dynamic-import, unresolved, external.
- **Real spot checks:**
  - Keycloak `services/.../vault/FilesKeystoreVaultProviderFactory.java`: import on **line 9**, use on **line 25** (line 24 is `@Override`; the earlier "26" correction was off by one, checked against the pinned blob on Sat 28 Nov) → `services` → `server-spi`
  - one Artemis `app/...` import
  - one n8n `@/...` and one `@n8n/...` import
  - ~20 random references per language, checked by hand

**Adarsh's timeline:** now → ~04:00 index + Java resolver · Sat 08–12 TS core (relative, paths + extends, workspaces) · 12–14 barrels, dynamic imports, coverage · 14:00 checkpoint: all three repos.

---

## D2: Handling n8n's size (~1.7M TS lines), Sat 28 Nov 00:51

**Why:** n8n is ~1.7× the 1M-line budget, has the hardest TS resolution, and its pnpm workspace (`packages/*`, `packages/@n8n/*`, `packages/frontend/**`, `packages/modules/**`, `packages/extensions/**`, `packages/quality/**`, `scripts/experimental/*`) yields far more than the 10–25 boxes a newcomer can take in. `packages/nodes-base` (integration nodes) likely dominates size and hotspots.

**Decisions**
1. **Size-scaled budget:** ≤ 3 min per 1M analysed lines cold (≈ 5 min for n8n), ≤ 30 s warm for any repo. The report shows lines analysed per second. (Adarsh)
2. **Exclude non-product workspaces**, disclosed in the report's methods section: `packages/quality/**`, `scripts/experimental/*`, plus tests, fixtures and generated files (same filters as the eligibility cloc count). `packages/extensions/**` stays unless it turns out to be samples. (Adarsh)
3. **Fixed module-group map per repo** in `corpus.yaml` for the overview. n8n, roughly: core · workflow · cli/server · editor-ui · design-system/frontend libs · `@n8n` backend libs · modules · nodes-base · extensions · other. Drill-down opens the real packages. Groups come from build manifests plus explicit mappings, so they're deterministic. (Adarsh, reviewed by Abdulla for readability)
4. **`nodes-base` as one collapsed group** with a node count. **Top-5 variety rule:** at most 2 of the Top 5 from the same group. (Iva to confirm)
5. **Run n8n first:** pass-1 indexing on n8n before the resolver is finished, to measure time and memory early. (Adarsh)
6. **Backup repo:** the original plan reserved a TypeScript repo with at least two years of history and 300k+ lines under the same cloc filters. n8n now emits analyzer output, so Anmol defers the search unless a repo-specific blocker prevents a correct report at the 14:00 checkpoint.
7. **Memory guard:** stream and cache the index per file. Never keep all syntax trees in memory, only the compact index. (Adarsh)

**Extra work:** Adarsh ≈ 1 h (exclude list, group map, early timing run) · Anmol ≈ 30 min (backup repo) · Iva one ranking setting.

---

## D3: Every repo gets project-rule and structural findings, Sat 28 Nov 00:53

**Why:** Artemis's EntityManager rule only covers Artemis. Keycloak and n8n would otherwise get only cycles and hotspots, and their Top 5 could be five hotspots. Rules the project wrote down itself are the strongest evidence ("project rule violated").

**Findings from checking the repos**
- **n8n** (root `AGENTS.md` at the pinned SHA): TypeORM (`@n8n/typeorm`) must stay in the persistence layer. Only `@n8n/db` and backend persistence adapters may import it. Services, controllers, handlers, commands and factories must not import it, including subpaths. Tests, migrations and helper-only adapters are exempt. New violations fail CI via the `typeorm-persistence-boundary` code-health rule, and existing ones sit in a baseline that may only shrink.
- **Keycloak:** no comparable internal rule found. `server-spi-private` is a private API for *external* extensions; Keycloak's own modules use it legitimately, so it must not be flagged.

**Decisions**
1. **n8n project rule:** the TypeORM persistence boundary, checked on resolved imports. Roles come from n8n file naming (`*.service.ts`, `*.controller.ts`, `*.handler.ts`, `*.command.ts`, factories). Exemptions as documented. Tactic: **use an intermediary** (go through `@n8n/db` repositories). Artemis's EntityManager rule gets the same tactic label. (Iva)
2. **Baselined violations:** compare our detections with n8n's baseline file, which gives a precision/recall check on real ground truth. Label matches as "project rule violated (known, baselined by maintainers)", not as new discoveries. The baseline size and its shrink over time can feed the bonus. (Iva + Anmol)
3. **Generic structural check for all three repos:** an oversized, highly depended-on component (size and incoming references both in the repo's top percentiles). Label "structural observation", tactic **split module / increase cohesion**. Together with the D2 variety rule, this keeps any Top 5 from being only hotspots. (Iva)
4. **Keycloak rule search:** Anmol spends at most 20 minutes on contributor docs, ArchUnit tests and enforcer configs. If a written internal rule exists, add it. Otherwise the report says plainly that no documented rule was found, and Keycloak relies on cycles, hotspots and the structural check. (Anmol)
5. **One shared documented-rule detector:** rule text + source link (at the pinned SHA), applicable roles, forbidden targets, exemptions, one violating and one conforming fixture. Artemis and n8n are configuration, not separate code. (Iva, fixtures by Anmol)

**Dependencies on Adarsh:** file roles and resolved import targets, already covered by D1.

**Effort:** Iva ≈ 2–3 h (shared rule detector + structural check) · Anmol ≈ 1 h (fixtures for both rules + Keycloak search).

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

**Effort:** Iva ≈ 30 min (config table + validator check) · Anmol: one line in the judge prompt.

---

## D5: Robustness corpus now, evaluation corpus only if time allows, Sat 28 Nov 00:59

**Why:** the original plan kept only fixtures and the three delivery repos. A full labelled corpus doesn't fit while Adarsh is busy with the resolver, but more repos are still valuable for proving determinism and testing the resolver. Anmol also wants a real evaluation corpus, if there's time.

### Committed: robustness corpus (3 extra repos, no labelling, no LLM)
| Shape | Candidate (Anmol verifies + pins SHA in `corpus.yaml`) | Stresses |
|---|---|---|
| Small Java app (sanity check) | `spring-projects/spring-petclinic` | Fast end-to-end run, Spring roles, clean baseline |
| Angular/TS library | `angular/components` | tsconfig paths, barrels, re-exports (like Artemis's client) |
| pnpm TS monorepo | `vitejs/vite` | Workspace packages, `exports` fields (like n8n) |

No size requirement (not delivered).

- **Runs per repo:** use `driftguard analyze <id> --no-judge`, `driftguard determinism <id> --runs 3`, and `driftguard bench <id>`. Compare two empty-cache runs and one with a different worker setting. Record per-stage runtime, lines per second, and resolver coverage, including parse errors, ambiguous, unresolved, and external references.
- **Doesn't run:** precision labelling, LLM, weight calibration (thresholds are repo-relative percentiles, frozen before the reviewer test).
- **Should:** a robustness check on Artemis only (reformat + add comments → top findings unchanged).
- **Outputs:** rows in the results table (stability, coverage, runtime), plus early warnings for Adarsh on resolver gaps.
- **Owner/timing:** Anmol, ≈ 1 h setup. Small samples tonight / Sat morning; full automatic run from the 20:00 checkpoint in the background.

### Stretch: evaluation corpus (Anmol, only if time allows)
- **Go/no-go at the Sun 00:00 checkpoint.** Start only if all three delivery reports pass their checks (traceability, robustness, coverage targets) and the bonus core is done or on track.
- **Minimal version:** 3–4 additional real repos (Java and TS, different styles). For each, 2 people label the top 5 findings blind (*valid & actionable / valid but minor / wrong*). Report precision@5 and agreement between the two labellers. ≈ 15 min labelling per repo, plus run time.
- **Rules:** never tune thresholds or ranking on these repos, since ranking is frozen before evaluation. Reuse the robustness-corpus repos if they fit, to save clone and run time.
- **If skipped:** the report says the evaluation covers the three delivery repos plus the reviewer and newcomer tests, and lists the evaluation corpus under next steps.

---

## D6: Bonus = overall before/after comparison + one case study, Sat 28 Nov 01:01

**Why:** CHECK24 asks "better or worse after AI?". A single case study (the original plan) doesn't answer it overall. All detectors are deterministic, so re-running them on the March 2025 snapshot is nearly free.

**Decisions**
1. **Re-run stages 1–5 on `pre_ai`** (last default-branch commit before 2025-03-01 UTC), with identical detector versions, equally long history windows anchored to each snapshot, and renamed files matched. Disclose coverage changes between snapshots. (Adarsh)
2. **Overall changes, per 1k analysed lines** (the repos grew):
   - module arrows added/removed
   - cycles appeared/broken
   - hotspots entering/leaving the top 10%
   - oversized components
   - documented-rule violations: Artemis EntityManager, and the n8n TypeORM baseline count at both snapshots ("baseline shrinking" trend). (Iva)
3. **"Drift isn't automatically bad", with fixed rules:**
   - **Improvement:** cycle broken · rule violations down · oversized component split
   - **Erosion:** new cycle · rule violations up · oversized component grew further
   - **Neutral:** new arrows following the existing direction between modules

   Verdict **Better / Worse / Mixed** per dimension (Structure, Change risk), each linked to its changes. (Iva)
4. **Case study (deep dive), as in the original plan:** one documented Artemis change with a maintainer-written rationale. Show *observed structural change*, *documented intent* and *observed consequence* separately. The consequence stays open if follow-up evidence is missing. (Anmol)
5. **AI involvement only with explicit provenance:** AI co-author trailers or bot authors. Report the counts and whether those commits touch eroded areas. No further claims. (Anmol)
6. **Scope:** Artemis first. Keycloak and n8n if time allows (re-runs only).
7. **View:** a simple before/after table plus highlights on the module map. (Abdulla)

**Timing:** only after all three current-state reports pass their checks. ≈ 3–4 h spread across the team.

---

## D7: Booking people for the reviewer and newcomer tests, Sat 28 Nov 01:02

**Why:** the actionability test needs 2 reviewers and the understandability test needs 3 newcomers. Without booking, neither happens.

**Decisions**
1. **Reviewers (2): Abdulla and Anmol.** They didn't build the ranking, so Iva can't review. Each gets the shuffled candidates without scores, picks the first three to investigate and explains why. Compare with our ranking and with a "most frequently changed" baseline, and record disagreements. **When:** right after ranking is frozen at the **Sat 20:00 checkpoint**, ≈ 20 min per repo per person.
2. **Newcomers (3): people from other teams** (a CHECK24 mentor is a welcome bonus, but don't rely on it). **When:** **Sat ~21:00**, combined with the hallway usability test from the UI plan. ≈ 5 min each, timed: name two modules, explain one arrow in the correct direction, open its source. **Recruit by Sat afternoon** via Discord and neighbouring tables.
3. **Materials (Anmol, ≈ 30 min):** a one-page task sheet per test, plus a CSV form (participant, task, time, success, where stuck).
4. **If fewer than 3 newcomers:** run with whoever we get and report the real number honestly (e.g., "2 of 2 completed in under 2 minutes"). Never quietly swap in teammates.

---

## D8: Ranking follows the original plan (no noisy-OR), Sat 28 Nov 01:02

**Decisions**
1. **Order:** verified project-rule breaches first. All other candidates are ranked by the **average of two repo-relative percentiles: change activity and structural exposure**. Raw measurements on every card. Ties broken by stable ID. Up to five findings shown. Thresholds and ranking frozen before the reviewer evaluation (Sat 20:00).
2. **One card per entity:** if several findings hit the same entity, the card takes the **highest** single score and lists all facts. The D2 variety rule (max 2 of the Top 5 from one module group) still applies.
3. **Definitions per finding type:**
   | Finding | Activity | Exposure |
   |---|---|---|
   | Cycle | Distinct commits touching its witness files | Number of outside modules referencing the component |
   | Hotspot | File activity (qualifying commits) | The current method's branch count relative to its language |
   | Oversized component (D3) | File churn | Incoming references from outside its module |
4. The earlier noisy-OR card-score idea is dropped.

---

## D9: Tests and fixtures are excluded for every repo, Sat 28 Nov 02:00

**Why:** PLAN §3.1 spelled out test exclusion only for n8n, but the eligibility count (cloc) excluded common test and fixture paths for all three repos, and hotspots count production files only. Keeping tests elsewhere would also add test → production arrows to the module map.

**Decisions**
1. Default excludes for all repos (`analyzer/driftguard/git/paths.py`, listed in the report's methods section): `**/src/test/**`, `**/test/**`, `**/tests/**`, `**/testsuite/**`, `**/__tests__/**`, `**/__mocks__/**`, `**/fixtures/**`, `**/__fixtures__/**`, `**/e2e/**`, `*.spec.ts(x)`, `*.test.ts(x)`. Generated, vendored and template code (`node_modules`, `vendor`, `generated`, `resources/templates`, `*.min.js`) stays excluded too, and so do build-output folders (`build`, `dist`, `out`, `target`) when they appear before any `src` segment. A plain `**/build/**` glob would also drop Java packages named `build` (Artemis `programming.domain.build`).
2. No `*Test.java` pattern: production classes such as Artemis's `SeededStructuralTests` exist.
3. `.d.ts` files stay in, because relative imports must resolve to them (D1).
4. Per-repo additions go in `corpus.yaml`.

**Effect:** Artemis at `d8fc4519563d` goes from 1.33M to 552k analysed lines (7,206 files). (Adarsh)

---

## D10: Adarsh creates `corpus.yaml` and the config loader, Sat 28 Nov 02:00

**Why:** the per-repo exclusions and module-group maps (D2) are inputs to Adarsh's stages, and nothing can run end to end without them.

**Decisions**
1. Adarsh writes `analyzer/driftguard/config.py` (pydantic boundary model) and `corpus/corpus.yaml` with the three delivery repos and pinned SHAs from PLAN §2, the n8n exclusions (D2) and the first module-group maps.
2. Anmol owns the file from then on, including the robustness corpus (D5) and the n8n contingency (D2).

---

## D11: Vue single-file components are parsed (script blocks), Sat 28 Nov 03:00

**Why:** n8n's frontend has 1,652 `.vue` files (about 11 MB) next to 14,091 `.ts` files. With Java/TS/TSX only (D1), `editor-ui` and `design-system` would lose most of their code and imports, and imports of `./Foo.vue` would count as unresolved.

**Decisions**
1. Parse the `<script>` / `<script setup>` blocks of `.vue` files with the TypeScript extractor. Template and style are blanked (newlines kept), so line numbers match the original file. (Adarsh)
2. Lines of code for `.vue` count the script blocks only; templates are not analysed. Disclosed in the methods section.
3. `*.spec.vue` is excluded like other tests (D9).

**Effect (n8n `71e12b4b1283`):** +168,232 lines and +14,746 imports from 1,652 components; 4 components with parse errors.

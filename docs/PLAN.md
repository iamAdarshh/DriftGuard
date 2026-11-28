# DriftGuard plan (CHECK24 track, hackaTUM 2026)

> **Credit:** this implementation plan was proposed by **Anmol**. The team reviewed it and extended it with decisions D1–D8 (rationale in [`decisions.md`](decisions.md)).
> This file replaces the earlier "consolidated plan" and "ideation" documents. Tools and team setup: [`TECH_STACK.md`](TECH_STACK.md). UI rules: [`DESIGN.md`](DESIGN.md).

**Goal:** build an interactive architecture map and a ranked maintainability report for **Artemis, Keycloak and n8n**. A developer opening an unfamiliar repository should understand its main modules within two minutes and be able to follow any finding to the source that supports it. Complete and test all three reports before starting the March 2025 bonus.

**Team:** Adarsh (git, parse, model, performance) · Iva (analysis, ranking, drift) · Abdulla (viewer, design) · Anmol (corpus, fixtures, CI, LLM judge).
**Key times:** project registration Sat 10:00 · checkpoints Sat 10:00 / 14:00 / 20:00, Sun 00:00 / 05:00 · code freeze Sun 07:00 · submission Sun 10:00.

---

## 1. Challenge and judging criteria

From CHECK24's deep-dive slides ("Visualise and judge a codebase"):
- **Context:** +65% PRs per month compared with a year ago; 122 repos consolidated into 1. "Is the project better than before? Right now, nobody can tell."
- **Task:** analyse and judge 3 repos: the shared `ls1intum/Artemis` plus 2 of our choice (2+ years old, 300k+ lines without assets). **Deliver per repo:** an interactive visualisation and a quality report.
- **Pipeline:** Repository → Parse → Model → Visualise → Analyse (deterministic) → LLM Judge → Explain (LLM on top). "A team that just pipes files into an LLM won't win this."
- **Quality over quantity:** two judge dimensions with real evidence beat nine with vague LLM text.
- **Provided:** LLM budget of $150 per day per team, resetting at midnight CET. [CHECK24 LLM access](https://hackatum.check24.de/llm)
- **Bonus / tiebreaker:** better or worse after AI? Compare before and after March 2025: architectural drift, emerging hotspots, AI-generated risk. "Drift isn't automatically bad."

| Criterion | What it means | Our answer |
|---|---|---|
| Actionability | Most important findings first, not 500 warnings | Rule breaches first, then a deterministic ranking. Up to 5 findings, each with a specific first inspection (§5) |
| Traceability | Click a finding, land on the graph and the lines | Every finding carries node ids + file + line range + pinned SHA. Graph and source open together (§3.4) |
| Understandability | Newcomers see the main modules in minutes | Overview of 10–25 named module groups with arrow direction, plus a keyboard-accessible list (§3.4) |
| Robustness | Same repo twice, same top findings | Stages 1–5 deterministic; identical facts, layout and finding order across runs and worker counts (§7) |
| Efficiency | AI only where deterministic can't | ≤ 5 judgement calls + 1 synthesis call per repo; up to 15 separate on-click explanations; cached reruns make zero calls; per-stage runtime and estimated USD in the report (§6) |

---

## 2. Repositories

| Repository | Pinned snapshot | Eligibility and purpose |
|---|---|---|
| Artemis | [d8fc4519563d](https://github.com/ls1intum/Artemis/tree/d8fc4519563de28366e80edd77d2020a2c7a5157) | Required shared repository. Exercises the Java server and TypeScript client together. |
| Keycloak | [f291cdda9895](https://github.com/keycloak/keycloak/tree/f291cdda9895cc33986290e8dfcf38960c798327) | Created July 2013. 489,537 filtered Java and TypeScript code lines. |
| n8n | [71e12b4b1283](https://github.com/n8n-io/n8n/tree/71e12b4b1283a464b860f467b92a8029400d0759) | Created June 2019. 1,726,929 filtered TypeScript code lines. A large pnpm workspace with many packages. |

- The eligibility check used cloc 2.06 and excluded blanks, comments, assets, common test and fixture paths, vendor directories and generated files. Keep the counting configuration with the results.
- **n8n contingency (D2):** n8n stays in the delivery set. Reopen the backup search only if n8n has a repo-specific blocker at the 14:00 report checkpoint. A replacement still needs two years of history and 300k+ lines under the same cloc filters.
- **Robustness corpus (D5):** three extra repos, not delivered and with no size requirement, used only for determinism, runtime and resolver coverage: `spring-projects/spring-petclinic` (small Java sanity check), `angular/components` (tsconfig paths, barrels, re-exports), `vitejs/vite` (pnpm workspace, `exports` fields). Anmol verifies them and pins SHAs in `corpus/corpus.yaml`.

---

## 3. Pipeline

### 3.1 Repository (deterministic, Adarsh)
- Pin each input to a commit. Record the full SHA, inclusion and exclusion rules, tool versions, source lines by language, and lines covered by the analyzer.
- Collect 12 months of reachable git history ending at each snapshot, in a single `git log --numstat -M` pass. Follow detected renames, count non-merge commits once, and report the number of bot commits and bulk changes (> 50 files) excluded from activity metrics.
- **n8n exclusions (D2):** `packages/quality/**`, `scripts/experimental/*`, plus tests, fixtures and generated files (same filters as the eligibility count), disclosed in the report's methods section. `packages/extensions/**` stays unless it turns out to be samples.

### 3.2 Parse (deterministic, Adarsh)
Tree-sitter for Java, TypeScript and TSX, plus the `<script>` blocks of Vue components (D11), in two passes:
- **Pass 1, index** (parallel per file, cached by content hash): declarations, packages, workspace names, configured aliases, exports and re-exports, raw import specifiers.
- **Pass 2, resolve** (single process, dictionary lookups): tsconfig `paths` (longest prefix) → `baseUrl` → relative → workspace package → external.

**Resolver scope (D1)**
| Priority | Java | TypeScript |
|---|---|---|
| Must (by Sat 14:00) | Explicit imports, same-package types, wildcard imports, static imports, nested types | Relative imports (.ts/.tsx/.d.ts/index), tsconfig `paths`/`baseUrl` with the full `extends` chain (incl. configs inside workspace packages), nearest tsconfig per file, workspace packages (`exports`/`main`/`types`), barrel files (`export *` / `export {X} from`, max depth 5, loop-guarded), type-only vs value imports |
| Should | Fully qualified names in code | `export * as ns`, default re-exports, literal `import('…')` marked `dynamic` (Angular lazy routes) |
| Won't (reported, never guessed) | Reflection, Spring string config, generated code | Computed dynamic imports, `require(variable)`, module augmentation. `node_modules` counts as external |

- **Each resolved reference records:** source entity, target entity, kind (`import`/`type_ref`/`static_import`/`reexport`/`dynamic`), `type_only`, status (`resolved`/`external`/`ambiguous`/`unresolved`/`parse_error`), barrel chain, file, SHA and line range. Ambiguous references stay ambiguous with their candidates listed.
- **Coverage per module** = resolved / (resolved + ambiguous + unresolved), external excluded. Targets: **Java ≥ 95%, TypeScript ≥ 90%**. Parse failures, ambiguous, external and unresolved references are reported per module, so reviewers can interpret sparse regions of the graph.
- **Fallback:** if barrel resolution slips, references stop at the barrel with a `via_barrel` flag. Module-level arrows stay correct; only class-level precision drops.
- tsconfig files are JSONC, so they need a tolerant parser (one pinned dependency, e.g. `pyjson5`).
- Branch points per method are counted from the same AST, using a versioned list of constructs per language.
- **Real extraction test:** Keycloak `services/.../vault/FilesKeystoreVaultProviderFactory.java` imports `KeycloakSession` on **line 9** and uses it on **line 25** (`create(KeycloakSession session)`; line 24 is `@Override`, verified against the pinned blob by the Java resolver). Its target interface lives in `server-spi`, so expect a navigable `services` → `server-spi` dependency, visible even when it produces no finding. [Use site](https://github.com/keycloak/keycloak/blob/f291cdda9895cc33986290e8dfcf38960c798327/services/src/main/java/org/keycloak/vault/FilesKeystoreVaultProviderFactory.java#L9-L25) · [Declaration](https://github.com/keycloak/keycloak/blob/f291cdda9895cc33986290e8dfcf38960c798327/server-spi/src/main/java/org/keycloak/models/KeycloakSession.java#L38)

### 3.3 Model (deterministic, Adarsh)
- A directed graph with three levels: module → package/folder → class/file. Boundaries come from build manifests, workspace packages and explicit feature-directory mappings. Preserve Artemis's client/server grouping.
- An arrow from A to B means a source entity in A has a resolved reference to an entity in B. Module arrows keep the distinct source-file count and the underlying evidence IDs. Each finding is labelled with its level, so a module-level loop can't be mistaken for a runtime call sequence.
- **Module groups (D2):** a fixed group map per repo in `corpus.yaml` keeps the overview at 10–25 boxes. n8n, roughly: core · workflow · cli/server · editor-ui · design-system/frontend libs · `@n8n` backend libs · modules · nodes-base (collapsed, with a node count) · extensions · other.
- Publish stable IDs, typed edges, evidence, coverage and metrics through the versioned `analysis.json` contract. Sort records canonically before hashing. Load large evidence tables on demand.

### 3.4 Visualise (deterministic, Abdulla)
- Open on roughly 10–25 named module groups, with positions precomputed from sorted inputs and pinned layout settings. Neutral colours, visible arrow direction, coverage per module, and a keyboard-accessible list of the same relationships.
- Selecting a finding opens its graph path next to the highlighted source; selecting another arrow changes the source excerpt. The repository, SHA and finding ID live in the URL.
- Local excerpts and pinned upstream links let the demo navigate evidence without a model call.
- UI qualities (accessibility, hierarchy, feedback, motion, responsiveness) follow [`DESIGN.md`](DESIGN.md) and the UI section of [`TECH_STACK.md`](TECH_STACK.md).

### 3.5 Performance budget (Adarsh, D2)
≤ 3 min per 1M analysed lines from cold (≈ 5 min for n8n), ≤ 30 s warm for any repo. The report shows per-stage runtime and lines analysed per second. **n8n runs first:** pass-1 indexing on n8n before the resolver is finished, to measure time and memory early. Only the compact index stays in memory, never all syntax trees.

---

## 4. Findings

### 4.1 Detectors (deterministic, Iva)
**Dependency cycles.** Find strongly connected components in the module graph. For each component with at least two modules, emit one finding with a reproducible example loop: start with the edge supported by the most frequently changed participating file, find a shortest return path, and break ties by stable ID. Provide a source witness for every hop, and mark loops that involve type-only references.

**Maintenance hotspots.** Count distinct qualifying commits per production file, excluding bot commits and bulk commits (> 50 files). Find the most branch-heavy method in the current file. A file qualifies when both its activity and that method's branch count are in the top 10% for its language in the repository, and at least three qualifying commits touched it. Link representative commits and the current method. Claims that the method itself changed repeatedly need method-level diff evidence.

**Documented project rules (D3).** One shared detector, configured per rule: rule text + source link at the pinned SHA, roles it applies to, forbidden targets, exemptions, one violating and one conforming fixture. A clean scan is a valid outcome.
- **Artemis:** no direct `EntityManager` / `EntityManagerFactory` injection into services, controllers or other Spring beans (Artemis server development guidelines). Confirm the class role and injected type, and link the exact use site.
- **n8n:** TypeORM (`@n8n/typeorm`) stays in the persistence layer. Services, controllers, handlers, commands and factories must not import it, including subpaths. Tests, migrations and helper-only adapters are exempt (root `AGENTS.md`). Roles come from file naming (`*.service.ts`, `*.controller.ts`, …). Compare detections with n8n's maintained baseline of known violations (a precision/recall check on real ground truth). Label matches "project rule violated (known, baselined by maintainers)".
- **Keycloak:** Anmol spends at most 20 minutes looking for a written internal rule (contributor docs, ArchUnit tests, enforcer configs). `server-spi-private` is a private API for *external* extensions and must not be flagged. If no rule exists, the report says so.

**Oversized, highly depended-on component (D3).** Size and incoming references both in the repo's top percentiles. Applies to all three repos.

**Implemented detector boundary.** All four checks run through `analyse/registry.py` on parsed, resolved programs. A detector publishes a `schema.Finding` only after checking its graph node, source span, and pinned snapshot blob. The analyzer uses that same finding contract for ranking and `analysis.json`; it has no separate candidate schema. Cycles cite a source witness for every loop hop. Oversized components cite an outside-module incoming edge. Hotspots cite the current method span and up to three recent qualifying *file* commits; they do not claim that the method changed in those commits. Documented-rule findings cite both the exact forbidden use and the rule text in the pinned repository. If either witness is unavailable, no rule finding is published.

Hotspot eligibility uses the midrank top decile for both qualifying file-commit count and the file's most branch-heavy current method, with all analysed files of the same language as peers. At least three qualifying commits are required. The project-rule matcher is shared between Artemis and n8n: Artemis requires an `EntityManager`/`EntityManagerFactory` injection into a Spring bean and an explicit `jakarta.persistence` or `javax.persistence` target; n8n checks `@n8n/typeorm` imports, including resolved subpaths and TypeORM names re-exported through another package (`import { In } from '@n8n/db'`: the resolver follows the barrel into the `@n8n/typeorm` package), in business-logic roles. All forbidden names on one import line form one finding. Documented persistence adapters and the code inside `@n8n/db` are exempt. Keycloak has no configured project rule. The n8n baseline comparison remains a separate corpus verification task (D3), so a finding is not described as newly introduced or baselined without that comparison.

### 4.2 Evidence labels
**project rule violated** (requires a documented rule) · **structural observation** · **maintenance hypothesis**.

### 4.3 Tactic mapping (D4)
Remedies use only the modifiability-tactics catalogue (Bass, Clements & Kazman), and only where the evidence supports them.
| Finding | Label | Suggested tactic | Only when |
|---|---|---|---|
| Documented rule broken | project rule violated | Use an intermediary | Always: the rule names the intermediary (repository / `@n8n/db`) |
| Dependency cycle | structural observation | Restrict dependencies; alternatively abstract common services (dependency inversion via an interface) | Alternative only when the witness edge points at one concrete class |
| Oversized component | structural observation | Split module; or increase cohesion | "Increase cohesion" only if the LLM judge confirms mixed responsibilities with cited lines |
| Hotspot | maintenance hypothesis | None by default; increase cohesion | Only if the branch-heavy method also sits in an oversized component. Otherwise the card says "inspect first" |

---

## 5. Ranking (deterministic, Iva, D8)
1. Verified project-rule breaches first.
2. All other candidates are ranked by the **average of two repo-relative percentiles: change activity and structural exposure**.
   | Finding | Activity | Exposure |
   |---|---|---|
   | Cycle | Distinct commits touching its witness files | Number of outside modules referencing the component |
   | Hotspot | File activity (qualifying commits) | The current method's branch count relative to its language |
   | Oversized component | File churn | Incoming references from outside its module |
3. One card per entity: the card takes the highest single score and lists all facts. Duplicate evidence is merged.
4. **Variety rule (D2):** at most 2 of the Top 5 from the same module group, and at most 2 of the same finding type (rule breaches exempt). If the caps leave fewer than five, the next cards that respect the group cap fill the rest.
5. Raw measurements on every card. Ties broken by stable ID. Up to five findings shown, each with a specific first inspection.
6. Thresholds and ranking are frozen at the Sat 20:00 checkpoint, before the reviewer evaluation.

**Implemented ranking convention.** Percentiles use `(peers below + 0.5 × peers tied) / all peers`, rounded to six decimals; a singleton or all-equal population ranks at 0.5. The peer population includes entities without findings. A cycle is measured against peers on the same scale: its witness files' distinct commits against every analysed file's qualifying commits, and the outside modules depending on it against each module's count of depending modules. Verified project-rule breaches sort first by stable finding ID. Other findings use the average of their activity and exposure percentiles, with stable-ID ties. A merged card keeps the best individual finding as its primary, carries the union of facts, evidence, reference IDs and commits, and takes the highest individual numeric score. The Top 5 contains at most two cards from any module group and at most two of one finding type (rule breaches exempt), topped up in rank order if the caps leave fewer than five; unselected findings remain in `analysis.json` after the ranked cards.

---

## 6. LLM stages (Anmol)

### 6.1 Judge
- One evidence packet per top finding. Cap the full request at 3,000 input tokens and 2,048 output tokens including reasoning. Codex CLI uses CHECK24's Responses gateway with `gpt-6-luna` at high reasoning effort.
- It asks: which maintenance task may be harder, which evidence supports that, what the reviewer should inspect first, and what uncertainty remains. "Insufficient evidence" is an allowed answer.
- **Tactics:** per finding, only the tactics allowed in §4.3, plus `none` and `insufficient_evidence`. The validator rejects anything else.
- Validate evidence IDs and line ranges. During evaluation, manually audit whether the cited code supports the interpretation. Cache accepted responses by evidence hash, prompt version, model identifier and settings. If the gateway fails or a response fails validation, show the factual card.

### 6.2 Explain
- One synthesis call per repository over the validated judgements and the ordered findings: a brief maintainer summary citing a finding ID for each repo-specific claim. The renderer supplies measured facts, ranking, counts and links.
- **LLM judgement** follows **Fix first** and precedes **Module map** in the overview and report. It shows one cited judgement per ranked finding. The two buttons generate either the issue or the issue and one suggested fix for each of the Top 5. Each request uses the finding's pinned evidence packet and returns at most two sentences and 50 words. Filenames and line ranges link to the source.
- The report includes coverage, methods and the AI usage ledger. Markdown and print exports include the judgements shown in the report.

**Budget:** up to 5 judgement calls and 1 synthesis call per repo, plus 10 on-click judgements in the report (16 generations per pinned repo). A cached rerun or repeat click makes zero generation calls. Reserve costs in USD under CHECK24's $150 daily team limit before dispatch. The ledger renders estimated USD.

---

## 7. Acceptance tests

| Criterion | Test and evidence |
|---|---|
| Actionability | Two reviewers get the same shuffled candidates without scores, pick their first three investigations and explain why. Compare with our ranking and a most-frequently-changed baseline. Record disagreements. |
| Traceability | Check every published evidence span against the pinned git blob, and every cycle arrow against its source witness. Open each top finding in the viewer and check graph and source together. Target: 100% valid evidence links. |
| Understandability | Three newcomers identify two modules, explain an arrow in the correct direction and open its source. Target: at least two complete all three tasks within two minutes without coaching. Record where anyone gets stuck. |
| Robustness | Run stages 1–5 twice with empty caches and once with a different worker count. Facts, layout coordinates and ordered finding IDs must be identical. Assess variation in uncached LLM advice separately. Repeat on the robustness corpus (D5). |
| Efficiency | Report per-stage runtime, analysed lines, model calls, tokens, cache hits and USD cost. |

**People (D7)**
- **Reviewers:** Abdulla and Anmol, because they didn't build the ranking. Right after the ranking freeze at the Sat 20:00 checkpoint, ≈ 20 min per repo each.
- **Newcomers:** three people from other teams (a CHECK24 mentor is a welcome bonus). Sat ~21:00, combined with the hallway usability test, ≈ 5 min each. Recruit by Sat afternoon via Discord and neighbouring tables.
- **Materials (Anmol):** a one-page task sheet per test plus a CSV form (participant, task, time, success, where stuck).
- If fewer people show up, report the real number. Never quietly substitute teammates.

**Fixtures (Anmol, with `fixture-writer`)**
- **Graph:** clean dependency chain, introduced and removed cycle, type-only import, unresolved reference, bulk-formatting commit.
- **Resolver (D1):** java-wildcard, java-static, ts-paths-extends, ts-barrel (2 levels + loop), ts-workspace-exports, ts-type-only, ts-dynamic-import, external.
- **Rules (D3):** a violating and a conforming example per documented rule.
- **Real spot checks:** the Keycloak dependency above, one Artemis `app/...` import, one n8n `@/...` and one `@n8n/...` import, and ~20 random references per language checked by hand.

Observed results are reported next to targets.

**Evaluation corpus (D5, stretch):** decided at the Sun 00:00 checkpoint, only if all three reports pass their checks and the bonus is on track. 3–4 extra real repos, top 5 labelled blind by two people, report precision@5 and agreement. Never tune on them. If skipped, list it under next steps.

---

## 8. Historical bonus (D6)
Starts only after the three current-state reports pass their checks.
1. **Re-run stages 1–5 on `pre_ai`**, the last default-branch commit before 1 March 2025 UTC, with identical detector versions, equally long history windows anchored to each snapshot, and renamed files matched. Disclose coverage changes. (Adarsh)
2. **Overall changes per 1k analysed lines:** module arrows added/removed, cycles appeared/broken, hotspots entering/leaving the top 10%, oversized components, documented-rule violations (Artemis EntityManager; n8n TypeORM baseline count at both snapshots). (Iva)
3. **"Drift isn't automatically bad":**
   - **improvement:** cycle broken, rule violations down, oversized component split
   - **erosion:** new cycle, rule violations up, oversized component grew further
   - **neutral:** new arrows following the existing direction between modules

   Verdict **Better / Worse / Mixed** per dimension (Structure, Change risk), each linked to its changes. (Iva)
4. **Case study:** a documented Artemis change with a maintainer-written rationale. Inspect its parent and merge commits to isolate the local change. Present *observed structural change*, *documented intent* and *observed consequence* separately. If follow-up evidence is missing, the consequence stays open. An LLM may explain the maintainer's rationale; the measured event and ranking stay deterministic. (Anmol)
5. **AI involvement** is attributed only where explicit provenance exists (AI co-author trailers, bot authors). Report the counts and whether those commits touch eroded areas. (Anmol)
6. **View:** a before/after table plus highlights on the module map. (Abdulla)
7. Artemis first; Keycloak and n8n as time permits (re-runs only).

---

## 9. Delivery order
1. Agree on the evidence contract. Get one fixture working end to end, from source to graph to report. Verify the Keycloak dependency above. Run n8n pass-1 indexing early.
2. Run all three repositories (14:00 checkpoint). Inspect resolution gaps and sample Java and TypeScript edges before using the graphs for ranking.
3. Freeze the rule and ranking configuration (20:00). Produce three interactive maps and three reports, audit source links, and run the repeatability and usability checks.
4. Bonus (§8). Then protect time for fixes and rehearse the demo on local artifacts: show an unfamiliar module, open a finding, follow an arrow to the source, and display measured runtime, repeatability and spend.

**Adarsh's timeline (D1):** now → ~04:00 index + Java resolver · Sat 08–12 TS core (relative, paths + extends, workspaces) · 12–14 barrels, dynamic imports, coverage · 14:00 all three repos.

### Anmol’s implementation order

1. **Corpus and evidence.** Keep the six snapshots pinned in `corpus.yaml`. Run the robustness repos individually with `analyze --no-judge`, `determinism --runs 3`, and `bench`. Audit delivery references against the pinned Git blobs and compare the n8n TypeORM baseline with Iva’s detections when they are available.
2. **Judge.** Validate the evidence, fallback, cache, usage ledger, and summary with the offline gateway tests. Enable live calls after CHECK24 confirms the API, model, token accounting, pricing, and daily reset. The factual CLI path is available from `analyze --no-judge`.
3. **Detector acceptance.** Use the four merged fixtures. Adarsh’s source reader must expose pinned rule documents to Iva’s production detectors. Once the production path is wired, assert the clean and cyclic cases and the positive and negative cases for each rule. Add the history fixture for an introduced and removed cycle after these checks pass.
4. **Review and demo.** Run deterministic checks again after the ranking freeze, audit published findings, and do the blind review with Abdulla. Check the clean-chain viewer links before running the newcomer test. Start the Artemis bonus after the three current reports pass, and decide on the stretch evaluation at Sun 00:00.

See the [P4 verification record](p4/verification.md) and the [reviewer](p4/reviewer.md) and [newcomer](p4/newcomer.md) task sheets.

**Never cut:** traceability links, Top 5 with first inspections, the robustness check, fixtures.
**Cut first, in order:** evaluation corpus → bonus beyond Artemis → TS "Should" resolver items → print export.

---

## 10. Open questions for the CHECK24 team
- Delivery format: a hosted link, a repo + run script, or exported reports?
- Will they run the tool themselves to test robustness?
- Are AI co-author trailers acceptable as the only evidence for "AI-generated risk"?
- Does the €150 budget reset daily, and which models are available?

---

## 11. Research basis
- Cai et al. motivate combining architectural complexity and maintenance activity. The ranking weights are a hypothesis for the reviewer evaluation. [ICSE 2025: Understanding Architectural Complexity, Maintenance Burden, and Developer Sentiment](https://conf.researchr.org/details/icse-2025/icse-2025-research-track/118/Understanding-Architectural-Complexity-Maintenance-Burden-and-Developer-Sentiment-)
- Zhong et al. studied modular relationships between pairs of entities, which motivates showing a concrete dependency pair and the files supporting it. [ICSE 2025: PairSmell](https://conf.researchr.org/details/icse-2025/icse-2025-research-track/85/PairSmell-A-Novel-Perspective-Inspecting-Software-Modular-Structure)
- Muzammil et al. investigated the causes of line-level hotspots and found that automated accounts produce most hotspot edits, which motivates filtering bots and mechanical changes and showing representative commits. DriftGuard measures activity at file level. [MSR 2026: Source Code Hotspots](https://doi.org/10.1145/3793302.3793334)
- CodeSkyline studied coordinated views of structure, coupling and code. We test the corresponding navigation pattern through timed newcomer tasks. [VISSOFT 2026: CodeSkyline](https://ieeexplore.ieee.org/abstract/document/11767796)
- An exploratory study of LLM-assisted cycle refactoring motivates giving the model a small architectural question with explicit dependency evidence and room to abstain. [Empirical Software Engineering, Nov 2026: Refactoring architectural smells with large language models](https://link.springer.com/article/10.1007/s10664-026-10939-8)

Verified so far: the MSR 2026 and CodeSkyline papers. Check the ICSE 2025 and EMSE references before citing them in the pitch.

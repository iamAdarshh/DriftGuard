# P2 first steps: analysis and ranking

This is a working plan for P2's first implementation passes. It follows [PLAN.md](PLAN.md) §§4–5 and [decisions.md](decisions.md) D2–D4/D8. P1 owns parsing, history, the model and `schema.py`; P4 owns repository fixtures and corpus inputs. P2 can start the work below with small in-memory examples while those pieces are still being completed.

## Ready now

The analyzer's locked Python 3.15.2 environment already includes `rustworkx`, Polars, msgspec, pytest, Ruff and Pyright. Use `uv sync --project analyzer --locked` after a pull. No P2-specific package, service, API key, Node tool or database is needed for the first deterministic stages. The CLI and full repository pipeline are still being assembled.

## 1. Use the finding contract and check evidence provenance

**Meaning of evidence rules:** these rules decide whether a proposed finding has enough traceable support to publish. They are not score thresholds or a second ranking system. If the required source witness is missing, do not emit the finding. Detector-specific eligibility, such as a hotspot's top-10% threshold, belongs to its detector; ordering and Top 5 selection belong to step 2.

**One finding format:** use `driftguard.schema.Finding`, `Fact` and `Evidence` at detector output. `schema.py` now exists and is the public `analysis.json` contract. There is no need to introduce a parallel `Candidate` or `FindingDraft` type. In this plan, a *candidate finding* simply means a valid `Finding` before step 2 selects the Top 5. Keep P1's schema unchanged unless the team agrees to a schema change through the `schema-change` workflow. Pydantic is appropriate for this small output boundary; the large graph and history inputs remain P1's msgspec types.

**Checks to implement around the contract:**

1. Every finding names existing graph node IDs, a stable finding ID, its graph level, one PLAN §4.2 evidence label, raw facts, and a concrete first inspection. Keep node IDs, facts, evidence spans and reference IDs in their documented sort order.
2. Every finding has at least one source span. The schema already checks that line numbers are positive and ordered; P2 should also ensure the file path is a source path in the pinned snapshot and that each span actually backs the claimed edge, reference, method or rule use. A cycle needs a witness for *every* hop, not merely one span somewhere in the cycle.
3. Use `ModelGraph.snapshot.sha` while constructing findings and ensure it equals the surrounding `Analysis.meta.sha` when emitting the report. The SHA is stored once at the analysis root; it does not need to be duplicated in each `Finding` or `Evidence` object. Later integration should verify spans against the git blob at that SHA.
4. Preserve uncertainty: unresolved or ambiguous references do not prove a dependency or rule breach. A clean scan is a valid detector result. The LLM cannot create missing evidence.

**First deliverable:** synthetic `ModelGraph`/`History` examples and small tests for a valid finding, a missing witness, a node ID absent from the graph, unsorted evidence, and a mismatched snapshot SHA at report assembly. Use P1's `Node`, `Edge.evidence`, `Snapshot` and `History` types directly. A helper may validate provenance, but it should return or reject the existing `schema.Finding`, not convert through another findings schema.

## 2. Build deterministic ranking utilities

**Output:** pure functions plus unit tests for repo-relative percentiles, stable ties, finding order, one card per entity, and the Top 5 selection. Follow PLAN §5 and D8: verified project-rule breaches first; other findings use the average of activity and exposure percentiles. A merged card takes its highest individual finding score and retains all facts. Cap the Top 5 at two cards per module group. Retain raw measurements and a specific first inspection on each card.

Test inputs in different orders, equal measurements, fewer than five candidates, duplicate findings on one entity, and a module group that would otherwise fill the Top 5. Fix the percentile tie convention explicitly in code and tests so results do not depend on input order. Do not tune thresholds against evaluation repos.

**Implemented convention:** a percentile is `(number of peers below + half the peers tied) / peer count`, rounded to six decimals; a singleton or all-equal population is 0.5. Callers supply the full appropriate repository peer population, including entities that are not findings. Verified project-rule findings form the first tier and sort by stable ID within that tier. The selected card is the best individual finding on an entity; it carries the union of facts, evidence, reference IDs and commits from the other findings on that entity. The selected card keeps the highest individual numeric score, when one exists. The ranked five appear first in `findings`; remaining findings follow by ID.

**Ranking rule:** `analyzer/AGENTS.md`, PLAN §5 and D8 all specify the average of the activity and exposure percentiles. D8 explicitly drops the earlier noisy-OR card-score idea. No formula alignment is needed for this step.

The `add-detector` skill also requires one tactic for every detector, while PLAN §4.3 intentionally allows no tactic for a standalone hotspot. Resolve that instruction conflict before finalizing hotspot output.

## 3. Implement two detectors against parsed programs

**Dependency cycle:** run `rustworkx` SCC on module-level edges. Emit one finding for each SCC with at least two modules. Select a reproducible example loop: start with the edge supported by the most frequently changed participating file, find a shortest return path, and break ties by stable IDs. Every hop needs its own `Edge.evidence` source span. Tests: clean chain, two-node cycle, three-node cycle with multiple valid paths, missing evidence, and input order permutations. Use the graph snapshot SHA for the report. Add the type-only label when P1 exposes that edge property.

**Oversized depended-on component:** compute size and outside-module incoming-reference measures from `Node.metrics` and resolved edges, then apply repository-relative thresholds. Emit a structural observation with a concrete incoming-edge witness and the `split module` tactic. Tests: large isolated node, small high-fan-in node, qualifying node, equal-percentile boundary, and missing evidence. The `increase cohesion` suggestion remains gated on cited LLM judgement, so the deterministic detector should not assert it.

**Implemented:** both detectors implement the registry's `detect(AnalysisContext) -> tuple[Finding, ...]` protocol and run by default in the full pipeline. Cycle findings come from `rustworkx` module SCCs; oversized findings require both class LOC and outside-module incoming references to reach the top-decile midrank percentile. The cutoff is in `analyse/config.py`. Detector findings are verified against source blobs, then scored and ranked before `analysis.json` is emitted. Parsed positive and negative fixtures, alternate-loop, missing-witness, order-stability and percentile-boundary tests cover the first two detectors. Hotspot and documented-rule detection remain separate later steps.

## 4. Prepare hotspot and documented-rule logic without claiming integration

**Hotspot:** independently implement and test the qualifying-file calculation: distinct non-bot, non-bulk production commits; at least three qualifying commits; activity and current method branch count both in the top 10% within the same language. A file-level churn count does not prove that one method changed repeatedly. Use method-level diff evidence before making that claim. Final detector wiring needs P1 to expose the current method identity and branch count alongside graph/history input.

**Documented project rule:** write a typed rule configuration and a pure match function with violating and conforming examples for Artemis's `EntityManager` injection and n8n's TypeORM persistence boundary. Include role filters, forbidden targets, exemptions, a pinned rule-source link, and a source-use witness. A clean scan is valid. Final matching waits for P1's resolved target and source-role fields; P4 supplies the repository fixtures and checks n8n's maintained baseline.

## Handoffs and verification

| Owner | Input P2 needs | Why |
| --- | --- | --- |
| P1 | Stable resolved edges with source and target roles, type-only status, and code spans | Documented rules and cycle labeling must not guess unresolved references. |
| P1 | Method identity and branch count accessible to the hotspot detector | File-level `complexity_max` alone cannot identify the method to show. |
| P1 | Module-group mapping and report assembly | The Top 5 variety rule and snapshot-SHA check need these shared inputs; `schema.py` is already present. |
| P4 | Positive and negative fixture repos plus expected findings | Detector acceptance and repeatability checks need independent ground truth. |

Run `make check-fast` for each change and a three-run determinism check once the fixture runner exists. In the current chat sandbox, Python's default multiprocessing forkserver cannot bind a Unix socket, so the parallel-parser test fails there; run the standard command in a normal terminal or CI for the authoritative result. Unit tests for P2's pure functions can run locally without the repository pipeline.

## After these steps

Integrate the registry and report assembly, run against P4's fixtures, inspect real resolved edges with P1, then calibrate ranking on the designated calibration inputs. Historical drift starts only after all three current-state reports pass their checks, per PLAN §8.

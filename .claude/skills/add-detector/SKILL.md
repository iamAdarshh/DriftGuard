---
name: add-detector
description: Step-by-step procedure for adding or changing a DriftGuard detector (cycle, hub, layer bypass, encapsulation, unstable dependency, hotspot, hidden coupling, etc.). Use whenever a new finding type is introduced or detector logic changes.
---

# Add or change a detector

1. **Decide the mapping first** (write it in the PR description):
   - finding `type` (snake_case), `dimension` (`structure` | `change_risk`)
   - exactly one catalogue tactic: split module · increase cohesion · encapsulate · use an intermediary · restrict dependencies · abstract common services · defer binding
   - the facts it emits (named metrics) and the evidence it attaches (file + line range)
2. **Fixture first:** use the `fixture-writer` agent to create `fixtures/<type>/` with `expected.json`, plus a negative twin if false positives are likely.
3. **Implement** `analyzer/driftguard/analyse/detectors/<type>.py`:
   - `run(graph, history, calibration) -> list[Finding]`
   - thresholds come from `calibration.yaml` as repo-relative percentiles
   - sort findings by id before returning; evidence sorted by (file, start_line)
4. **Register** it in `analyse/registry.py` with its severity weight.
5. **Ranking:** define the finding type's *activity* and *exposure* percentiles (PLAN §5). Thresholds and ranking freeze at the Sat 20:00 checkpoint; never tune on evaluation-corpus repos.
6. **Copy:** title and fact template follow the `finding-copy` skill.
7. **Verify:** `make check-fast`, then `make determinism REPO=fixture-<type>`, then ask the `determinism-auditor` agent to review.
8. **Corpus:** add a seeded mutation for this type in `corpus/mutations/` so recall can be measured.

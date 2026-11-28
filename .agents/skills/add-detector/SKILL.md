---
name: add-detector
description: Step-by-step procedure for adding or changing a DriftGuard detector (dependency cycle, maintenance hotspot, documented project rule, oversized component). Use whenever a new finding type is introduced or detector logic changes.
---

# Add or change a detector

1. **Decide the mapping first** (write it in the PR description):
   - finding `type` (snake_case), `dimension` (`structure` | `change_risk`)
   - its **evidence label**: project rule violated (needs a documented rule) · structural observation · maintenance hypothesis
   - its tactics from the fixed mapping in PLAN §4.3 (D4), with the condition under which each applies. "None" is valid (hotspots). Never add a tactic outside the mapping.
   - the facts it emits (named metrics) and the evidence it attaches (node ids + file + line range + pinned SHA)
2. **Fixture first:** use the `fixture-writer` agent to create `fixtures/<type>/` with `expected.json`, plus a negative twin if false positives are likely.
3. **Implement** `analyzer/driftguard/analyse/detectors/<type>.py`:
   - implement the `Detector` protocol, `detect(context: AnalysisContext) -> tuple[Finding, ...]`; read only resolved references (never ambiguous or unresolved ones)
   - write a `validate_<type>_finding` evidence check and publish each finding through `analyse.evidence.publish(check, ...)`, so a finding without valid evidence is left out
   - thresholds are repo-relative percentiles from config, no magic numbers
   - sort findings by id before returning; evidence sorted by (file, start_line)
4. **Register** it in `analyse/registry.py`.
5. **Ranking:** define the finding type's *activity* and *exposure* percentiles (PLAN §5). Thresholds and ranking freeze at the Sat 20:00 checkpoint; never tune on evaluation-corpus repos.
6. **Copy:** title and fact template follow the `finding-copy` skill.
7. **Verify:** `make check-fast`, then `make determinism REPO=fixture-<type>`, then ask the `determinism-auditor` agent to review.
8. **Corpus:** run it on the robustness corpus (D5) to check determinism and runtime.

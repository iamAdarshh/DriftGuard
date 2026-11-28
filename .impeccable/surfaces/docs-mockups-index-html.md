---
version: 1
slug: "docs-mockups-index-html"
primary_target: "docs/mockups/index.html"
related_targets: ["docs/mockups/overview.html","docs/mockups/finding.html","docs/mockups/drift.html"]
---

Scope: static example mockups of the DriftGuard viewer (repos, repo overview, finding detail, drift). Mode: Operate.
Audience and job: CHECK24 judges and engineers on a 1366x768 projector; understand modules in < 2 min, reach the #1 fix in <= 3 interactions, see drift in 1.
Constraints: docs/DESIGN.md wins (tokens, blue/orange status with icons, light default + dark, motion tokens). Findings, ranking, LLM text and verdicts are sample data and are labelled as such; groups, arrows, sizes, coverage and evidence lines are real Artemis output.

## Direction contract
THESIS: The repo as a surveyed site plan. Refuses the dashboard-of-cards default: the map and the ranked list carry the page, not KPI tiles.
OWN-WORLD: Paper-white ground (#f7f6f2), ink-navy text, one survey-blue accent, orange only for erosion/high severity. Public Sans for UI, JetBrains Mono for code, ids and measurements. 1px drafting rules, no shadows on content, tabular numerals.
STORY: Verdict first, then what to fix first, then where it sits on the map, then the code that proves it.
SIGNATURE: The module map drawn as a plan: client and server as two lanes, the shared core as a hub band at the foot of each lane; arrows into core are counted on the band, not drawn, so feature-to-feature arrows stay readable.
MOTION: State only: 120 ms hover, 200 ms panels, one pulse on selected nodes; none under reduced motion.
ANTI: KPI hero tiles, gradients, glass, side-stripe cards, eyebrows, emoji icons, hairball graph.
seed: none (pinned)

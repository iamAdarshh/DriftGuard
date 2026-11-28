---
name: finding-copy
description: Writing rules for finding titles, facts, judgements, drift summaries and report text in DriftGuard. Use when writing any user-facing text in the report or viewer.
---

# Finding and report copy

**Structure of a finding card (PLAN §6.2):** Facts → Interpretation (LLM) → Action → Graph → Source.

- **Evidence label first:** "Project rule violated", "Structural observation" or "Maintenance hypothesis".
- **Title:** what, with a number, e.g. `Services inject EntityManager directly: 3 Spring beans` or `Dependency cycle between 4 modules`.
- **Facts:** 2–4 bullets, each a number with its unit and scope. "17 incoming references from outside the module (top 2% in this repo)".
- **Interpretation:** ≤ 2 sentences, labelled "LLM judgement", citing evidence IDs and line ranges. "Insufficient evidence" is a valid answer.
- **Action:** a specific first inspection. Name a tactic only if the PLAN §4.3 mapping allows it for this finding; hotspots say "Inspect first" without a tactic.
- **Bonus changes (PLAN §8):** say the class first ("Improvement:", "Erosion:", "Neutral:"), then what changed and its measured effect.

**Tone:** plain, specific, neutral. No "critical!!!", "terrible", "amazing". No blame on authors. Prefer "appears to" for LLM-inferred responsibilities.
**Numbers:** always with a unit or comparison (percentile, before → after).

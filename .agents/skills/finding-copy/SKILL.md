---
name: finding-copy
description: Writing rules for finding titles, facts, judgements, drift summaries and report text in DriftGuard. Use when writing any user-facing text in the report or viewer.
---

# Finding and report copy

**Structure of a finding card:** Title → Facts → Judgement (LLM) → Evidence → Why it matters → First step → Effort.

- **Title:** `"<Tactic>" violated: <what, with a number>`
  e.g., `"Use an intermediary" violated: 14 controllers call repositories directly`
- **Facts:** 2–4 bullets, each a number with its unit and scope. "17 incoming dependencies (top 2% in this repo)".
- **Judgement:** ≤ 2 sentences, labelled "LLM judgement", must reference a fact and a line range.
- **Why it matters:** one sentence about change cost ("every change to X ripples into 9 modules").
- **First step:** a named tactic + a concrete target ("Use an intermediary: route through `ExerciseService`").
- **Drift:** say the class first ("Healthy evolution:", "Erosion:", "Needs review:"), then what changed and its effect.

**Tone:** plain, specific, neutral. No "critical!!!", "terrible", "amazing". No blame on authors. Prefer "appears to" for LLM-inferred responsibilities.
**Numbers:** always with a unit or comparison (percentile, before → after).

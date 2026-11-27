---
name: llm-judge
description: Rules for building evidence packs, prompts and validation for DriftGuard's LLM judge (finding judgements and drift intent). Use when working in analyzer/driftguard/judge/ or editing prompts.
---

# LLM judge

**Purpose:** add one evidence-backed judgement on top of deterministic facts. The LLM never finds, removes or ranks.

## Inputs (only these)
1. Top-K findings per repo (K=15, configurable)
2. Module one-liners (name, top classes, README snippet → 1 sentence)
3. Drift events with class `needs_review` (intent check)

## Evidence pack (≤ 4k tokens, enforced)
- facts (metrics, cycle members, offending edges)
- neighbour names (in/out), class and method signatures
- **one** bounded code snippet: the largest/most complex methods ±10 lines, **with line numbers**
- last 5 commit messages touching the file(s)
- for drift: the before/after facts + commit messages/PR titles + matching ADR/README lines

## Output (pydantic-validated JSON)
Finding: `responsibilities[]`, `violated_tactic`, `assessment` (≤ 2 sentences), `evidence_lines[]`, `suggested_fix_tactic`, `first_step`, `confidence` (0–1).
Drift intent: `intentional` (yes/no/unclear), `which_tactic`, `evidence` (commit SHAs, lines), `reason` (1 sentence).

## Validation (drop the judgement on failure; never retry with a looser prompt)
- tactic names ∈ catalogue
- every `evidence_lines` entry lies inside the snippet sent
- assessment mentions at least one fact from the pack

## Settings
- temperature 0, a fixed model id, prompts versioned in `judge/prompts/<name>.v<N>.md`
- cache key = sha256(prompt version + model + evidence pack); the cache lives in `.cache/judge.sqlite`
- ledger entry per call: purpose, model, tokens in/out, € estimate, cache_hit

## Budget
€150/day/team. Estimate before full runs: calls × avg tokens × price. Run Tier 2 judges only on the test half.

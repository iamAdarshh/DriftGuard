---
name: llm-judge
description: Rules for building evidence packs, prompts and validation for DriftGuard's LLM judge (finding judgements and the per-repo summary). Use when working in analyzer/driftguard/judge/ or editing prompts.
---

# LLM judge

**Purpose:** add one evidence-backed judgement on top of deterministic facts. The LLM never finds, removes or ranks.

## Inputs (only these)
1. The top findings per repo (at most 5 judgement calls)
2. One synthesis call per repo over the validated judgements (maintainer summary citing finding IDs)
3. Bonus case study only: explaining a maintainer's documented rationale (the measured event stays deterministic)

## Evidence pack (≤ 3,000 input tokens, enforced)
- facts (metrics, cycle members, offending edges)
- neighbour names (in/out), class and method signatures
- **one** bounded code snippet: the largest/most complex methods ±10 lines, **with line numbers**
- last 5 commit messages touching the file(s)
- bonus case study only: the maintainer's documented rationale (PR text, ADR/README lines)

## Output (pydantic-validated JSON = `schema.Judgement`, PLAN §6.1)
Per finding: `maintenance_task` (which task may be harder), `interpretation`, `first_inspection`, `uncertainty`, `tactic`, `evidence_ids`. "Insufficient evidence" is an allowed answer.
Per repo: `schema.Summary` (`text`, `finding_ids`): every repo-specific claim cites a finding id.

## Validation (on failure show the factual card; never retry with a looser prompt)
- `tactic` ∈ the tactics PLAN §4.3 allows for this finding, plus `none` and `insufficient_evidence` (D4). It may reject a tactic, never introduce one
- every cited evidence id / line range lies inside the packet sent
- the interpretation mentions at least one fact from the packet

## Settings
- temperature 0, a fixed model id, prompts versioned in `judge/prompts/<name>.v<N>.md`
- cache key = sha256(evidence pack + prompt version + model id + settings); the cache lives in `.cache/judge.sqlite`
- ledger entry per call: purpose, model, tokens in/out, € estimate, cache_hit

## Budget
€150/day/team. Estimate before full runs: calls × avg tokens × price. Initial budget: ≤ 18 calls across all three repos; a cached rerun makes zero calls. Enforce the budget before dispatch.

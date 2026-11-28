# Product

<!-- impeccable:product-schema 1 -->

Written from `docs/PLAN.md` and `docs/DESIGN.md` (2026-11-28). Lines marked *(assumed)* were inferred, not confirmed by the team. `docs/DESIGN.md` stays the source of truth for visual decisions.

## Platform

web

## Users
- **CHECK24 judges and engineers** evaluating the hackaTUM 2026 track: expert, busy, sceptical of AI hand-waving. They look at a repo they do not know, on a laptop or a projector, for a few minutes each.
- **A developer new to a repository** who needs its main modules and the first thing worth fixing.

## Product Purpose
DriftGuard turns a Java or TypeScript repository into an architecture map and a short, ranked maintainability report. Success: a newcomer understands the main modules in under 2 minutes, finds the #1 thing to fix and its code in at most 3 interactions, and sees whether the repo got better or worse since March 2025 in 1 interaction.

## Positioning
Every claim is traceable: each finding carries node ids, file, line range and the pinned commit, and the deterministic pipeline produces byte-identical output. The LLM only interprets the top findings and is always labelled; it never creates, removes or reorders them.

## Operating Context
- Demo and judging at hackaTUM: projector at 1366×768, light theme, short attention.
- Three delivery repositories: Artemis (Java + Angular), Keycloak (Java + TypeScript), n8n (TypeScript workspace).
- Data comes from `analysis.json` (contract in `analyzer/driftguard/schema.py`) plus `references.json`; the layout is precomputed by the analyzer.
- Before/after comparison: `pre_ai` snapshot (last commit before 1 March 2025) vs `head`.

## Capabilities and Constraints
- Views: repos, repo overview (verdicts → Top 5 → module map), explore (drill-down group → module → package → class), finding detail, drift, print report. Command palette; all state in the URL.
- Finding types: dependency cycle, maintenance hotspot, documented project rule violated, oversized depended-on component. Evidence labels: project rule violated / structural observation / maintenance hypothesis.
- Remedies only from the modifiability-tactics catalogue (Bass, Clements & Kazman), per PLAN §4.3.
- Stack: React + Vite + Cytoscape.js + shadcn/ui (viewer owner: Abdulla).
- Undecided: final finding ranking thresholds (frozen Sat 20:00); output-size split of `analysis.json`.

## Brand Commitments
- Name: DriftGuard. Personality: calm, precise, evidence-first; a professional analysis tool, not a marketing site.
- Copy follows the `finding-copy` skill: plain, specific, neutral, numbers always with units or context. LLM text is labelled "LLM judgement".

## Evidence on Hand
- Real analysis output for Artemis, Keycloak and n8n in `results/<repo>/<sha>/` (groups, modules, arrows, coverage, activity, timings).
- **Absent:** detector findings, rankings, LLM judgements and drift verdicts are not built yet. Mockups must label any such content as sample data and must not present it as a real result.

## Product Principles
1. Evidence before opinion: facts first, interpretation second, always linked to source.
2. One primary message per view; everything else is on demand.
3. Determinism is visible: pinned SHA, coverage and method are always one step away.
4. Drift is not automatically bad: improvements, erosion and neutral change are shown separately.

## Accessibility & Inclusion
WCAG 2.2 AA. Full keyboard operation, status never by colour alone (blue/orange palette with icons and labels), every graph has a list/table twin, zoom to 200%.

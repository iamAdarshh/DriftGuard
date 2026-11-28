---
version: 1
slug: "docs-mockups-v2-index-html"
primary_target: "docs/mockups/v2/index.html"
related_targets: []
---

Scope: interactive static mockup of the rebuilt DriftGuard viewer (repos, repo overview with module map, finding detail, drift since March 2025, report). Mode: Operate. Mockup only; viewer/src untouched until approved.
Audience and job: a CTO deciding "better or worse, and what to fund first", and developers who need the code behind a finding. 1366x768 projector and laptops. Module map understood in < 2 min, #1 fix and its code in <= 3 interactions, drift in 1.
Constraints: real analyzer output for Artemis, Keycloak, n8n; LLM judgement and summary are labelled placeholders to be replaced later. Graph: React Flow + ELK layout. Status never by colour alone. A new world replaces "Ink and signal" only after Abdulla agrees.

## Direction contract
THESIS: The codebase as a surveyed geological sheet: module groups are formations with unit codes, cycles are red faults, drift is erosion and deposition. Refuses the KPI-tile dashboard.
OWN-WORLD: Slate shell (#1f2a33) on near-white sheet; flat, unmodulated formation tints per group; fault red reserved for cycles and erosion; survey blue for improvement; Archivo for UI, JetBrains Mono for every measurement; legend column as a stratigraphic column.
STORY: Verdict sentence, then the five numbered fixes, then where each sits on the map, then the code and commits that prove it, then what changed since March 2025.
FIRST VIEWPORT: Slate top bar (repo, views, search). Left 372px: verdict sentence at 30px and Fix first list. Centre: React Flow module map, client and server lanes, unit codes on tinted groups, faults in red. Right 288px: legend by size, selection summary, LLM judgement placeholder. Selecting a fix pans the map to its group.
FORM: Geological Survey Sheet, assigned index 5 of 7. seed:c934656c3a4dfe2c. Raises: registered before/after sheets (botanical), flat tints (zoo), tabular mono density (datamatics), one finding owns the work area (feed), room-readable headline (metro).
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

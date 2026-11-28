---
name: corpus-add-repo
description: How to add a repository to corpus/corpus.yaml (delivery, robustness or evaluation repo) with pinned snapshots and verified size/activity. Use when choosing or adding repos.
---

# Add a repo to the corpus

1. Clone cheaply: `git clone --filter=blob:none --shallow-since=2023-01-01 <url> .cache/repos/<id>`
2. Verify:
   - age: first commit ≥ 2 years ago (`git log --reverse --format=%cs | head -1`; deepen if shallow)
   - size: `tokei --exclude <globs>` → **≥ 300k LOC without assets** for delivery repos
   - activity: commit counts in the 12 months before and after 2025-03-01 (both > 0; for delivery repos both substantial)
   - languages supported (Java / TypeScript)
3. Pin snapshots:
   - `head`: the current default-branch SHA
   - `pre_ai`: `git rev-list -1 --before=2025-03-01 <default-branch>`
4. Fill the entry: `id, url, role (delivery|robustness|evaluation), snapshots, module_groups, languages, loc_no_assets, first_commit, arch_style, why, exclude, known_issues, known_restructurings, license`.
5. `delivery` = Artemis, Keycloak, n8n · `robustness` = determinism/runtime/coverage only · `evaluation` = stretch, blind-labelled. **Never tune on `evaluation` repos.** Delivery repos need a `module_groups` map (10–25 groups for the overview).
6. `make corpus-run REPO=<id>` once to confirm it runs. Note the runtime in the PR.

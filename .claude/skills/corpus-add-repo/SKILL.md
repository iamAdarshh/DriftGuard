---
name: corpus-add-repo
description: How to add a repository to corpus/corpus.yaml (Tier 1 delivery or Tier 2 validation) with pinned snapshots and verified size/activity. Use when choosing or adding repos.
---

# Add a repo to the corpus

1. Clone cheaply: `git clone --filter=blob:none --shallow-since=2023-01-01 <url> .cache/repos/<id>`
2. Verify:
   - age: first commit ≥ 2 years ago (`git log --reverse --format=%cs | head -1`; deepen if shallow)
   - size: `tokei --exclude <globs>` → **≥ 300k LOC without assets** for Tier 1
   - activity: commit counts in the 12 months before and after 2025-03-01 (both > 0; for Tier 1 both substantial)
   - languages supported (Java / TypeScript)
3. Pin snapshots:
   - `head`: the current default-branch SHA
   - `pre_ai`: `git rev-list -1 --before=2025-03-01 <default-branch>`
4. Fill the entry: `id, url, tier, role (delivery|calibration|test|sanity), snapshots, languages, loc_no_assets, first_commit, arch_style, why, exclude, known_issues, known_restructurings, license`.
5. Assign the role so the Tier 2 calibration/test halves stay balanced by style and size. **Never tune on `test` repos.**
6. `make corpus-run REPO=<id>` once to confirm it runs. Note the runtime in the PR.

# Viewer mockups

Static example screens for the DriftGuard viewer, for Abdulla to take ideas from. They are not the viewer: `viewer/src` is untouched. `docs/DESIGN.md` remains the source of truth.

Open `index.html` in a browser, or serve the folder (`python3 -m http.server -d docs/mockups`). Add `?theme=dark` for the dark theme.

| File | View (DESIGN.md §2) |
|---|---|
| `index.html` | Repos: one row per repo with group-size strip, verdicts, coverage, stability |
| `overview.html` | Repo overview: verdict strip → Fix first (Top 5) → module map, with a list twin, selection summary and keyboard support |
| `finding.html` | Finding detail: facts → LLM judgement → why it matters → first step; evidence as a mini graph whose arrows switch the code excerpt |
| `drift.html` | Since March 2025: before → after numbers, changes per dimension (improvement / erosion / neutral / needs review), filterable arrow table |

## What is real and what is sample

- **Real** (Artemis `d8fc451`, `pre_ai` `93eba08`, Keycloak `f291cdd`, n8n `71e12b4`): groups, group sizes, arrows and their file counts, modules, coverage, commits, the exercise ⇄ programming cycle and the code lines shown as evidence. `artemis-data.js` is generated from `results/artemis/<sha>/analysis.json`.
- **Sample**: finding ranking and severity, LLM judgement text, effort, and the Structure / Change-risk verdicts. Each page says so in the bar at the top.

## Design choices worth discussing

- **Map as a site plan.** Client and server are two lanes (a Louvain clustering experiment on the module graph found this to be Artemis's strongest boundary). The shared `core` group sits as a band at the bottom of each lane: arrows into core are counted on each box (`→ core 457`) instead of drawn, which removes the 12 heaviest arrows (2,599 source files) and keeps feature-to-feature dependencies readable. Arrows under 20 files go to the list view.
- **Hover a finding to see where it sits** on the map; click a group for a text summary (what it uses, what uses it). That summary doubles as the screen-reader version.
- **Evidence first.** The finding page puts measured facts above the LLM judgement, and every citation in the judgement opens the matching code lines.
- **Colour.** Paper-white ground, ink-navy text, one survey-blue accent, orange only for erosion and high severity. Status always comes as icon + label + colour. Public Sans for the UI, JetBrains Mono for code and measurements.

Built with the `impeccable` skill (Operate mode; product context in `/PRODUCT.md`, direction in `.impeccable/surfaces/`). Its detector reports no issues. Checked at 1366×768 (light and dark) and 390 wide; on phones the map is replaced by its list, per DESIGN.md §8.

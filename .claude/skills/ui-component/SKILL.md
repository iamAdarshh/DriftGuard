---
name: ui-component
description: Checklist for building or changing any DriftGuard viewer component or view (graph, findings, report, drift view). Use for all work under viewer/src.
---

# Build a viewer component

1. Read `docs/DESIGN.md` (tokens, type scale, severity/drift semantics, motion, core tasks).
2. Start from a shadcn/ui primitive if one fits (Button, Card, Tabs, Sheet, Command, Tooltip, Table, Badge, Skeleton, Toast). Don't build a custom one when a primitive exists.
3. Props are typed from `src/types/analysis.ts`. No `any`.
4. **States:** loading (Skeleton), empty (explains why + next step), error (what happened + retry).
5. **Keyboard:** reachable with Tab, operable with Enter/Space, Esc closes overlays, arrow keys in lists. Visible focus ring (token).
6. **Semantics:** headings in order, landmarks (`header`, `nav`, `main`), `aria-label` on icon-only buttons, `aria-live="polite"` for async updates.
7. **Status = icon + label + colour**, never colour alone (severity, drift class).
8. **Graph views:** provide the equivalent list/table (same data, same selection state) and a text summary ("Module X: 17 incoming, 4 outgoing, in a cycle with Y").
9. **Feedback:** hover/active/selected styles; actions confirm (toast); selection updates the URL.
10. **Motion:** only `--duration-*` and `--ease-*` tokens; wrap in a reduced-motion check.
11. **Responsive:** check at 1440, 1366×768 and 390 wide.
12. Tests: one Vitest test for logic, plus add the view to the Playwright a11y suite.
13. Ask the `ui-reviewer` agent before opening the PR. For bigger visual passes use the `impeccable` skill (audit, then polish). In Claude Code: `/impeccable audit`. In Codex: ask for the impeccable skill by name.

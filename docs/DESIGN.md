# DriftGuard design system

Source of truth for the viewer. Owner: Abdulla. If `impeccable` or `design-taste-frontend` suggest something different, this file wins. Change it deliberately, not by accident.
Refine it Fri night with `/impeccable shape` (plan) and freeze tokens by Sat 10:00.

## 1. Who and what
- **Users:** CHECK24 judges and engineers, on laptops and a projector. Expert, busy, sceptical of AI hand-waving.
- **Personality:** calm, precise, evidence-first. A professional analysis tool, not a marketing site. Dense but breathable (taste-skill `VISUAL_DENSITY`: high).
- **Core tasks (usability targets):**
  1. A newcomer understands the main modules and how they connect: **< 2 min** from opening the repo.
  2. Find the #1 thing to fix and see its code: **≤ 3 interactions**.
  3. See whether the repo got better or worse since March 2025: **1 interaction** (snapshot toggle / drift tab).
  4. Share a finding with a colleague: **1 interaction** (copy deep link).

## 2. Information architecture
1. **Repos:** 3 cards (repo, LOC, Structure verdict, Change-risk verdict, stability %).
2. **Repo overview:** verdict strip → **Fix first (Top 5)** → module map → links to drift and report.
3. **Explore:** module map with drill-down (module → package → class), breadcrumbs, side panel with details, list/table view toggle.
4. **Finding detail:** facts → LLM judgement → evidence (code viewer with highlighted lines + mini graph) → why it matters → first step → effort.
5. **Drift (since March 2025):** verdict per dimension, Top 3 healthy changes, Top 3 erosions, events list with filters, map in diff mode.
6. **Report:** print-friendly, the same content in reading order, plus Method & AI ledger.

Global: command palette (⌘K / Ctrl+K) to jump to a module, class or finding. All state lives in the URL.

## 3. Hierarchy rules
- One primary message per view (a verdict or the Top 5). Everything else is secondary or collapsed.
- Hierarchy comes from size and weight first, then spacing, and colour last.
- Progressive disclosure: summary → details on demand (expand, side panel, drill-down).
- Numbers are prominent and come with context (unit, percentile, before → after).

## 4. Tokens (fill exact values in the Fri-night shaping session)
- **Type:** one sans family for UI + one mono for code. Scale: 12 / 14 / 16 / 20 / 24 / 32. Body 14–16. Line-height 1.5 body, 1.2 headings. Tabular numerals for metrics.
- **Spacing:** 4-px grid: 4, 8, 12, 16, 24, 32, 48.
- **Radius:** 6 (controls), 10 (cards). **Elevation:** 2 levels max.
- **Colour roles:** background, surface, border, text-primary, text-secondary, accent (one brand accent), focus ring.
- **Palette: "Ink and signal"** (chosen 2026-11-28; values in `viewer/src/styles.css`). Colour only carries meaning: actions and selection are ink (`#141414`), the header is a solid ink band, and blue (`#1747d6`) and orange (`#c03d0c`) are reserved for status, with blue also for links. Neutral grey canvas (`#f2f2f1`) under white surfaces. Dark theme is composed separately, not inverted. Every pair is checked: text ≥ 4.5:1, outlines, arrows and focus ≥ 3:1 (the focus ring turns light on the ink band).
- **Semantic colours** (colour-blind safe, always paired with icon + label):
  - severity: high / medium / low
  - drift: healthy (✓ icon), neutral (– icon), erosion (! icon), needs review (? icon). **Avoid relying on red/green alone:** use a blue/orange-based palette with icons.
  - dimensions: Structure, Change risk (two distinct neutral hues)
- **Themes:** light (default, best on projectors) + dark. Both must meet contrast.

## 5. Motion
- Purpose only: orient (where did I go?), confirm (it worked), connect (this finding ↔ these nodes).
- Durations: `--duration-fast` 120 ms (hover/press), `--duration-base` 200 ms (panels, tabs), `--duration-slow` 350 ms (graph camera moves). Easing: ease-out for enter, ease-in for exit.
- Selection highlight: instant colour change + one subtle pulse on the focused nodes.
- `prefers-reduced-motion`: no camera animation (jump instead), no pulses, fades ≤ 100 ms.

## 6. Feedback
- Hover, active, selected and focus states on every interactive element.
- Local interactions (select, filter, expand) respond in < 100 ms. Skeletons for anything slower than 300 ms.
- Toasts for copy link / export. Inline messages for errors with a retry.
- Empty states explain why ("No cycles found in this module") and what to do next.

## 7. Accessibility (WCAG 2.2 AA)
- Contrast ≥ 4.5:1 text, ≥ 3:1 UI components and graph edges that carry meaning.
- Full keyboard operation; logical tab order; skip link to main content; visible focus.
- The graph has a list/table twin with the same selection; every node has a text summary for screen readers.
- Status never by colour alone. Icon-only buttons have labels. Target size ≥ 24×24 px.
- Zoom to 200% without loss of content.

## 8. Responsiveness
- Desktop first: 1280–1920 wide; must look right on a 1366×768 projector.
- Tablet: side panel becomes a bottom sheet.
- Phone: report and finding detail readable; the graph is replaced by lists.
- Performance: first meaningful render < 2 s per repo; smooth pan/zoom up to ~200 visible nodes; layouts precomputed by the analyzer.

## 9. Copy
See the `finding-copy` skill. Plain, specific, neutral. LLM text is always labelled "LLM judgement".

## 10. Anti-patterns (don't)
Gradient hero sections, glassmorphism, decorative charts without meaning, rainbow severity scales, hairball graphs, infinite spinners, colour-only status, modal-on-modal, hype copy.

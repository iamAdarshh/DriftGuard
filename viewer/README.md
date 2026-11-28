# DriftGuard viewer

React app using P3's overview, dark Cytoscape graph panel, and Explore design. It reads the analyzer's `analysis.json`. Contributor rules: [`AGENTS.md`](AGENTS.md).

## Run it

```bash
npm ci                     # once
npm run dev                # http://localhost:5173
```

The dev server reads the analyzer output in `../results/` and serves it at `/data/`:

| URL                                | Content                                      |
| ---------------------------------- | -------------------------------------------- |
| `/data/index.json`                 | every analysed repo and snapshot, summarised |
| `/data/<repo>/<sha>/analysis.json` | the analysis file itself                     |

No results yet? Run `uv run driftguard analyze artemis` in `analyzer/` and reload. The active P3 viewer uses its original light page and dark graph panel. `DRIFTGUARD_RESULTS` configures `/data/` for both the dev and preview servers. All active pages use this shared API; results are loaded at runtime, without bundling analyses into the JavaScript build. A static deployment needs the same data endpoints.

P3's overview is served at `/`, `/overview`, and `/<repo>/` (for example `/artemis/`); Explore is at `/explore` and `/<repo>/explore`. Its repository picker uses `/data/index.json`, preferring the newest head snapshot for each repo. Delivery repositories are shown first; “Include robustness and other runs” reveals the rest. Direct links to those runs remain valid. `?snapshot=pre_ai` selects the older analysis when available. The graph keeps weighted fCoSE clustering and continuous gray-to-white coupling widths. **Highlight issue** colors only the selected cycle's cited example loop orange and dashed, including evidence below the display limit. A finding may describe a large strongly connected region while citing a smaller loop: membership alone does not select an arrow. The dev/preview server derives a compact reference index from the matching `references.json`; missing evidence leaves arrows unhighlighted. This changes neither coupling widths nor node positions. The list supports the same selections. Arrowheads use Cytoscape's node-boundary clipping with an explicit gap.

## Report, findings, and drift

- `/<repo>/report`: reading view and **Print or save as PDF**, opened by **Export report** on the overview.
- `/<repo>/findings/<encoded-id>`: facts, judgement (when available), first inspection, and pinned source evidence. Open it through **Fix first** on the overview.
- `/<repo>/drift`: verdicts, Top 3 improvements/erosions, classification/dimension filters, and before/after tables. Its dark Cytoscape graph uses the same weighted fCoSE layout and coupling widths as the overview. **Show drift overlay** toggles change markings without moving nodes; **Graph level** switches between groups and modules (a single-group repo starts at module level).

These pages use P3's navigation and scoped reading-page tokens. Overview and Explore retain P3's design and dark graph panels. Report/finding links preserve `?snapshot=pre_ai`; a cycle's **Highlight cited loop** returns to the existing graph.

All three dependency views share the same layout, graph styles, weight scale, and selection logic in `src/modules/shared/graph/`. Explore displays all module dependencies with continuous thin-gray-to-bold-white coupling, replacing the earlier binary strong/weak grid. Selecting an edge focuses its target's outgoing connections. The overview retains its strongest-connection display cap; hidden edges still affect layout.

The drift graph keeps line intensity and width for coupling. Dashed links labeled “New” are new dependencies; “New · cycle” identifies a new cyclic dependency. Labeled node borders show erosion (pink), improvement (blue), or mixed changes (lavender). Orange is reserved for the selected issue's exact cited loop. Changed and cited edges remain visible below the display cap. Removed edges stay in the before/after tables. A selectable graph list and the group change table provide a text alternative. `?map=plain`, `?mapLevel=module`, `?graphSelection=<id>`, and `?issue=<id>` preserve graph state in shared links alongside event filters.

The overview uses the analyzer's comparison verdicts, not finding-count thresholds. Stability comes from `stability.json` (repeated-run determinism), not the fraction of files without findings. Missing measurements are labeled explicitly. Generate them with `uv run driftguard compare <repo>` and `uv run driftguard determinism <repo>` in `analyzer/`, then reload the viewer.

## Local LLM judge and explanation prompts

Set up Codex CLI and put `LLM_API_KEY` in the ignored repository-root `.env` file with permissions `0600`. A process-local `LLM_API_KEY` takes precedence. DriftGuard reports CHECK24 usage in USD. [CHECK24 LLM access](https://hackatum.check24.de/llm)

From the repository root, smoke-test a public fixture and then generate the saved reports:

```sh
uv run --project analyzer driftguard analyze fixture-dependency-cycle --judge
uv run --project analyzer driftguard analyze artemis --judge
uv run --project analyzer driftguard analyze keycloak --judge
uv run --project analyzer driftguard analyze n8n --judge
```

Start `uv run --project analyzer driftguard explain-serve` and `npm --prefix viewer run dev` in separate terminals. Open the local viewer at `http://localhost:5173` and select a repository analysed with `--judge`. Under **Fix first**, choose **Generate judgement · Issue** or **Generate judgement · Issue and suggested fix**. Each action generates one cited judgement per ranked finding, up to five. The same section is available in Report, including Markdown download and print. Saved analysis retains its facts, judgements and source links when the prompt service is stopped.

## Checks

Use Node 24.15 or newer for the viewer test dependencies.

| Command             | What                                                                                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run typecheck` | TypeScript, strict                                                                                                                                                      |
| `npm run lint`      | ESLint                                                                                                                                                                  |
| `npm test`          | Vitest + Testing Library                                                                                                                                                |
| `npm run test:a11y` | Playwright + axe at 1366×768 and 390 wide, light and dark. Uses the small fixture results in `tests/data/sample-results/`. First run: `npx playwright install chromium` |
| `npx playwright test p3-integration.spec.ts` | P3 report/finding flow, exact cycle return link, and reading-page axe/phone checks |
| `npm run build`     | build into `dist/`; `npm run preview` also serves `/data/` |

## Layout

| Path                            | Contents                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------- |
| `src/index.css`                 | design tokens (Tailwind theme): colours, type scale, radius, motion                |
| `src/App.tsx`, `src/modules/` | active P3 routes, overview, Explore and shared navigation/data selection |
| `src/routes/` | report, finding and drift content; `src/routes.tsx` retains the legacy router for its tests |
| `src/components/`               | app shell, loading / empty / error states, `ui/` primitives (shadcn/ui style)      |
| `src/lib/data.ts`               | loading `/data/*` with retry; `src/types/analysis.ts` is generated by `make types` |
| `dev/results-plugin.ts`         | the dev-server endpoint above                                                      |

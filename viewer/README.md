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

No results yet? Run `uv run driftguard analyze artemis` in `analyzer/` and reload. The active P3 viewer uses its original light page and dark graph panel. `DRIFTGUARD_RESULTS` configures the retained `/data/` development endpoint; P3's repository picker reads the project's `results/` files directly.

P3's overview is served at `/`, `/overview`, and `/<repo>/` (for example `/artemis/`); Explore is at `/explore` and `/<repo>/explore`. Its repository picker reads `results/*/*/analysis.json`, preferring the newest head snapshot for each repo. The graph keeps weighted fCoSE clustering and continuous gray-to-white coupling widths. **Highlight issue** colors only the selected cycle's cited example loop orange and dashed, including evidence below the display limit. A finding may describe a large strongly connected region while citing a smaller loop: membership alone does not select an arrow. The dev/preview server derives a compact reference index from the matching `references.json`; missing evidence leaves arrows unhighlighted. This changes neither coupling widths nor node positions. The list supports the same selections. Arrowheads use Cytoscape's node-boundary clipping with an explicit gap.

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
| `npm run build`     | static build into `dist/`                                                                                                                                               |

## Layout

| Path                            | Contents                                                                           |
| ------------------------------- | ---------------------------------------------------------------------------------- |
| `src/index.css`                 | design tokens (Tailwind theme): colours, type scale, radius, motion                |
| `src/routes.tsx`, `src/routes/` | pages; every piece of state lives in the URL                                       |
| `src/components/`               | app shell, loading / empty / error states, `ui/` primitives (shadcn/ui style)      |
| `src/lib/data.ts`               | loading `/data/*` with retry; `src/types/analysis.ts` is generated by `make types` |
| `dev/results-plugin.ts`         | the dev-server endpoint above                                                      |

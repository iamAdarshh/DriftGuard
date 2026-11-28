# DriftGuard viewer

React app that shows the analyzer's `analysis.json`: repos, repo overview with module map, finding detail and drift. Design rules: [`docs/DESIGN.md`](../docs/DESIGN.md); example screens: [`docs/mockups/`](../docs/mockups/). Contributor rules: [`AGENTS.md`](AGENTS.md).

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

No results yet? Run `uv run driftguard analyze artemis` in `analyzer/` and reload. To point at another folder: `DRIFTGUARD_RESULTS=/path/to/results npm run dev`. Add `?theme=dark` to any URL for the dark theme (light is the default, for projectors).

The map refines the analyzer's starting coordinates with weighted fCoSE, without animation or randomized initialization. Layout uses all dependencies, including arrows below the display threshold. Edge width and neutral brightness encode distinct source-file count on a logarithmic scale; dark mode runs from gray to white, while light mode uses darker ink for stronger edges. **Highlight issue** marks the selected dependency cycle's supporting arrows orange and dashed, retaining their coupling widths and positions. Its evidence remains visible below the threshold and is labelled in the list view. Open issue details for dependencies within a single group; findings without dependency-edge evidence do not color unrelated arrows. These viewer positions do not alter the generated `analysis.json`.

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

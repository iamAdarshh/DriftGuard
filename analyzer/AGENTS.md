# analyzer/ rules

## Typed Python
- Python 3.15.2 (latest stable), managed with `uv`. Virtual env lives in `analyzer/.venv`; dependencies are pinned in `analyzer/requirements.txt` and read by `pyproject.toml` (setup: `uv sync --project analyzer`). Everyone uses the same version so output stays byte-identical across machines. Lint/format: ruff (incl. `ANN`, `TCH`, `UP` rules). Types: **pyright strict for all of `driftguard/`**, enforced in CI and by the Stop hook.
- Every function is fully annotated, including the return type. No implicit `Any`. `# type: ignore[...]` only with a reason comment.
- `Protocol` for stage and detector interfaces. `Literal` / `enum` for finding types, dimensions, tactics and drift classes.
- **Two kinds of models:**
  - **Boundary models** (the `analysis.json` contract, LLM outputs, `corpus.yaml`, config): pydantic v2, in `driftguard/schema.py` and `driftguard/config.py`.
  - **Internal hot-path data** (entities, nodes, edges, commits; millions of objects): `@dataclass(slots=True, frozen=True)` or `msgspec.Struct`. **Never pydantic in the hot path.**

## Speed (budget, PLAN 3.5: ≤ 3 min per 1M analysed lines cold, ≈ 5 min for n8n; ≤ 30 s warm)
- Heavy work runs in native code:
  - **parsing:** py-tree-sitter
  - **branch counts:** from the same AST, with a versioned construct list per language (no lizard)
  - **graph:** rustworkx
  - **tables:** Polars
  - **JSON:** orjson
- **Git history:** a single-pass `git log --numstat -M --format=...` parsed once: 12 months ending at each snapshot, renames followed, bot commits and bulk commits (> 50 files) excluded from activity and counted for the report. **No PyDriller** (it walks commits in Python and is too slow on large repos).
- networkx is allowed only in prototypes and tests.
- No pure-Python loops over all files × all commits. Aggregate with Polars.
- Parse in parallel (`ProcessPoolExecutor`, batched by file) and **merge results in sorted order**.
- Cache parse results per file content hash in `.cache/parse/` (bump `PARSER_REVISION` when extraction changes). Skip excluded paths before reading.
- Every stage reports its wall time into `meta.timings` (excluded from the determinism hash).
- Before optimising, profile (`perf-check` skill). Ask the `perf-reviewer` agent after changes in `git/`, `parse/`, `model/`.

## Parse and resolve (D1)
- **Pass 1, index:** Java, TS, TSX and Vue `<script>` blocks (D11); parallel per file, cached by content hash (`parse/`). **Pass 2, resolve:** single process, dictionary lookups.
- **Never guess references:** ambiguous stays ambiguous (candidates listed), unresolved is reported. Coverage per module = resolved / (resolved + ambiguous + unresolved), external excluded. Targets: Java ≥ 95%, TypeScript ≥ 90%.
- Tests and fixtures are excluded for every repo (D9); generated, vendored and template code too (`git/paths.py`). Per-repo extras and module-group maps live in `corpus/corpus.yaml`.

## Determinism and output
- Emit JSON with `orjson` using `OPT_SORT_KEYS | OPT_INDENT_2`. All lists are sorted before emitting. Floats rounded to 6 decimals.
- Hash exclusions: exactly `HASH_EXCLUDED` in `schema.py` (`generated_at`, `meta.timings`, `findings[].judgement`, `summary`, `ai_ledger`).

## Detectors (PLAN 4, D3, D4)
1. In scope: dependency cycles, maintenance hotspots, documented project rules (one shared detector, configured per rule), oversized highly depended-on component. They live in `analyse/detectors/<name>.py`, implement the `Detector` protocol (`detect(context: AnalysisContext) -> tuple[Finding, ...]`, registered in `analyse/registry.py`), and pass every finding through its evidence check with `analyse.evidence.publish` (a finding that fails is left out, never published).
2. Every finding has one **evidence label** (project rule violated · structural observation · maintenance hypothesis) and evidence: node ids + file + line range + pinned SHA.
3. Tactics only per the fixed mapping in PLAN 4.3, and only where the evidence supports them. A hotspot has no tactic by default ("inspect first").
4. Each detector has a fixture in `fixtures/<name>/` with `expected.json`, plus a test in `tests/detectors/`.

- Thresholds are repo-relative percentiles. No magic numbers in detectors. Thresholds and ranking freeze at the Sat 20:00 checkpoint.
- **Ranking (D8):** verified project-rule breaches first, then the average of two repo-relative percentiles (change activity, structural exposure). One card per entity (highest score), at most 2 of the Top 5 from one module group, ties broken by stable id.
- No network calls outside `git/` (cloning) and `judge/` (LLM).
- Tests: pytest (typed) + snapshot tests of `analysis.json` for fixtures.

## Native engine (stretch)
An optional Rust crate in `/engine` (PyO3 + maturin) may replace the parse/extract stage. It must produce **byte-identical** intermediate output on all fixtures and the corpus. Go/no-go at the Sun 00:00 checkpoint.

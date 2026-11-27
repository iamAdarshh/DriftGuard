# analyzer/ rules

## Typed Python
- Python 3.15.2 (latest stable), managed with `uv`. Virtual env lives in `analyzer/.venv`; dependencies are pinned in `analyzer/requirements.txt` and read by `pyproject.toml` (setup: `uv sync --project analyzer`). Everyone uses the same version so output stays byte-identical across machines. Lint/format: ruff (incl. `ANN`, `TCH`, `UP` rules). Types: **pyright strict for all of `driftguard/`**, enforced in CI and by the Stop hook.
- Every function is fully annotated, including the return type. No implicit `Any`. `# type: ignore[...]` only with a reason comment.
- `Protocol` for stage and detector interfaces. `Literal` / `enum` for finding types, dimensions, tactics and drift classes.
- **Two kinds of models:**
  - **Boundary models** (the `analysis.json` contract, LLM outputs, `corpus.yaml`, config): pydantic v2, in `driftguard/schema.py` and `driftguard/config.py`.
  - **Internal hot-path data** (entities, nodes, edges, commits; millions of objects): `@dataclass(slots=True, frozen=True)` or `msgspec.Struct`. **Never pydantic in the hot path.**

## Speed (performance budget: ~1M LOC cold ≤ 3 min, warm ≤ 20 s)
- Heavy work runs in native code:
  - **parsing:** py-tree-sitter
  - **complexity:** counted from the same AST (no lizard)
  - **graph:** rustworkx
  - **tables:** Polars
  - **JSON:** orjson
- **Git history:** a single-pass `git log --numstat -M --format=...` parsed once. **No PyDriller** (it walks commits in Python and is too slow on large repos).
- networkx is allowed only in prototypes and tests.
- No pure-Python loops over all files × all commits. Aggregate with Polars.
- Parse in parallel (`ProcessPoolExecutor`, batched by file) and **merge results in sorted order**.
- Cache parse results per file content hash in `.cache/parse/`. Skip excluded paths before reading.
- Every stage reports its wall time into `meta.timings` (excluded from the determinism hash).
- Before optimising, profile (`perf-check` skill). Ask the `perf-reviewer` agent after changes in `git/`, `parse/`, `model/`.

## Determinism and output
- Emit JSON with `orjson` using `OPT_SORT_KEYS | OPT_INDENT_2`. All lists are sorted before emitting. Floats rounded to 6 decimals.
- Hash exclusions: `generated_at`, `meta.timings`, `judgement`, `intent`.

## Detectors
1. live in `analyse/detectors/<name>.py` and implement the `Detector` protocol: `run(graph, history, calibration) -> list[Finding]`
2. map to exactly one catalogue tactic and one dimension (`structure` | `change_risk`)
3. attach evidence (file + line range) to every finding
4. have a Tier 0 fixture in `fixtures/<name>/` with `expected.json`, plus a test in `tests/detectors/`

- Thresholds are repo-relative percentiles from `analyse/calibration.yaml`. No magic numbers in detectors.
- Ranking is pure and deterministic: `score = impact × likelihood × severity × confidence`, ties broken by finding id.
- No network calls outside `git/` (cloning) and `judge/` (LLM).
- Tests: pytest (typed) + snapshot tests of `analysis.json` for fixtures.

## Native engine (stretch)
An optional Rust crate in `/engine` (PyO3 + maturin) may replace the parse/extract stage. It must produce **byte-identical** intermediate output on all fixtures and the corpus. Go/no-go at the Sun 00:00 checkpoint.

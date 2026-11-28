"""DriftGuard command line: `uv run driftguard analyze <repo-id>`."""

import tempfile
from pathlib import Path
from typing import TYPE_CHECKING, Annotated

import orjson
import typer

from driftguard import __version__
from driftguard.config import load_corpus
from driftguard.emit.writer import dumps
from driftguard.pipeline import CACHE, CORPUS, RESULTS, analyze, write

if TYPE_CHECKING:
    from driftguard.config import RepoConfig
    from driftguard.pipeline import Run
    from driftguard.schema import SnapshotName

app = typer.Typer(
    name="driftguard",
    help="Visualise and judge a codebase's maintainability.",
    no_args_is_help=True,
    add_completion=False,
)

COLD_SECONDS_PER_MLOC = 180.0  # PLAN 3.5: <= 3 min per 1M analysed lines, cold
WARM_SECONDS = 30.0  # PLAN 3.5: <= 30 s warm

RepoArg = Annotated[str, typer.Argument(help="Repo id from corpus/corpus.yaml.")]
CorpusOpt = Annotated[Path, typer.Option(help="Corpus file.")]
WorkersOpt = Annotated[int | None, typer.Option(help="Parse workers (default: all CPUs).")]


@app.callback()
def main() -> None:
    """DriftGuard analyzer."""


@app.command()
def version() -> None:
    """Print the analyzer version."""
    typer.echo(__version__)


@app.command("analyze")
def analyze_command(
    repo_id: RepoArg,
    snapshot: Annotated[str, typer.Option(help="head or pre_ai.")] = "head",
    workers: WorkersOpt = None,
    no_cache: Annotated[bool, typer.Option("--no-cache", help="Ignore the parse cache.")] = False,
    no_judge: Annotated[bool, typer.Option("--no-judge", help="Skip the LLM judge.")] = False,
    out: Annotated[Path, typer.Option(help="Results directory.")] = RESULTS,
    corpus: CorpusOpt = CORPUS,
) -> None:
    """Run the pipeline and write results/<repo>/<sha>/{analysis,references}.json."""
    del no_judge  # the judge (P4) is not wired in yet; findings are never changed by it
    repo = _repo(corpus, repo_id)
    run = analyze(
        repo,
        snapshot_name=_snapshot(snapshot),
        workers=workers,
        parse_cache=None if no_cache else CACHE / "parse",
    )
    path = write(run, out)
    _report(run)
    typer.echo(f"  wrote {path}")


@app.command("corpus-run")
def corpus_run(
    repo: Annotated[str | None, typer.Option(help="Only this repo.")] = None,
    corpus: CorpusOpt = CORPUS,
) -> None:
    """Analyse every delivery repo (or one) and write the results."""
    repos = [r for r in load_corpus(corpus).repos if r.role == "delivery" and repo in (None, r.id)]
    if not repos:
        raise typer.BadParameter(f"no delivery repo {repo!r} in {corpus}")
    for r in repos:
        run = analyze(r)
        typer.echo(f"  wrote {write(run)}")
        _report(run)


@app.command()
def bench(
    repo_id: RepoArg,
    cold: Annotated[bool, typer.Option(help="Run with an empty parse cache.")] = True,
    warm: Annotated[bool, typer.Option(help="Run again on the warm cache.")] = True,
    workers: WorkersOpt = None,
    corpus: CorpusOpt = CORPUS,
) -> None:
    """Time the pipeline against the budget (PLAN 3.5); exit 1 when over it.

    Cold = empty parse cache (the clone is reused: cloning is network time).
    """
    repo = _repo(corpus, repo_id)
    record: dict[str, object] = {"repo": repo.id, "sha": repo.snapshots.head}
    over = False
    with tempfile.TemporaryDirectory(prefix="driftguard-bench-") as tmp:
        cache = Path(tmp)
        for name, wanted in (("cold", cold), ("warm", warm)):
            if not wanted:
                continue
            run = analyze(repo, parse_cache=cache, workers=workers)
            timings = run.analysis.meta.timings
            assert timings is not None
            lines = sum(lang.lines for lang in run.analysis.meta.languages)
            budget = COLD_SECONDS_PER_MLOC * lines / 1e6 if name == "cold" else WARM_SECONDS
            ok = timings.total <= budget
            over |= not ok
            stages = " ".join(f"{k}={v:.1f}s" for k, v in timings.stages.items())
            typer.echo(
                f"{repo.id} {name}: {timings.total:.1f}s (budget {budget:.0f}s, "
                f"{'ok' if ok else 'OVER'}) {lines:,} lines, "
                f"{timings.lines_per_second:,.0f} lines/s; {stages}"
            )
            record[name] = {
                "total": round(timings.total, 3),
                "budget": round(budget, 3),
                "lines": lines,
                "stages": {k: round(v, 3) for k, v in timings.stages.items()},
                "parse_cache_hits": run.parse_cache_hits,
            }
    out = RESULTS / "bench" / f"{repo.id}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(orjson.dumps(record, option=orjson.OPT_SORT_KEYS | orjson.OPT_INDENT_2))
    if over:
        raise typer.Exit(code=1)


@app.command()
def determinism(
    repo_id: RepoArg,
    runs: Annotated[int, typer.Option(min=2, help="Runs; the last uses 1 parse worker.")] = 3,
    corpus: CorpusOpt = CORPUS,
) -> None:
    """Stages 1-5 must be byte-identical across runs (PLAN 7): empty parse cache
    each run, and a different worker count on the last one. Exit 1 if not."""
    repo = _repo(corpus, repo_id)
    seen: list[tuple[str, bytes]] = []
    for i in range(runs):
        with tempfile.TemporaryDirectory(prefix="driftguard-det-") as tmp:
            workers = 1 if i == runs - 1 else None
            run = analyze(repo, parse_cache=Path(tmp), workers=workers)
        refs = dumps(run.references)
        seen.append((run.hash, refs))
        typer.echo(f"run {i + 1} (workers={workers or 'all'}): analysis {run.hash[:16]}")
    same = len({h for h, _ in seen}) == 1 and len({r for _, r in seen}) == 1
    typer.echo("identical" if same else "DIFFERENT: stages 1-5 are not deterministic")
    if not same:
        raise typer.Exit(code=1)


def _repo(corpus: Path, repo_id: str) -> RepoConfig:
    try:
        return load_corpus(corpus).repo(repo_id)
    except KeyError as exc:
        raise typer.BadParameter(str(exc)) from exc


def _snapshot(value: str) -> SnapshotName:
    if value == "head":
        return "head"
    if value == "pre_ai":
        return "pre_ai"
    raise typer.BadParameter("snapshot must be head or pre_ai")


def _report(run: Run) -> None:
    meta = run.analysis.meta
    typer.echo(f"{meta.repo} @ {meta.sha[:12]} ({meta.snapshot})")
    for c in meta.coverage:
        ratio = c.coverage.ratio
        verdict = "ok" if ratio is not None and ratio >= c.target else "BELOW TARGET"
        typer.echo(f"  coverage {c.language}: {ratio} (target {c.target}, {verdict})")
    if meta.timings is not None:
        stages = " ".join(f"{k}={v:.1f}s" for k, v in meta.timings.stages.items())
        typer.echo(f"  {meta.timings.total:.1f}s: {stages}")
    groups, nodes, edges = run.analysis.groups, run.analysis.nodes, run.analysis.edges
    typer.echo(f"  {len(groups)} groups, {len(nodes):,} nodes, {len(edges):,} edges")
    typer.echo(f"  hash {run.hash[:16]}")

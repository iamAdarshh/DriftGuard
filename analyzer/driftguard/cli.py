"""DriftGuard command line: `uv run driftguard analyze <repo-id>`."""

import sqlite3
import tempfile
from dataclasses import replace
from pathlib import Path
from typing import TYPE_CHECKING, Annotated, cast

import orjson
import typer

from driftguard import __version__
from driftguard.config import load_corpus
from driftguard.emit.writer import dumps
from driftguard.judge.check24 import load_judge
from driftguard.judge.explain import Explainer, serve
from driftguard.judge.gateway import GatewayError
from driftguard.judge.service import Judge
from driftguard.pipeline import (
    CACHE,
    CORPUS,
    FIXTURES,
    RESULTS,
    analyze,
    analyze_directory,
    compare,
    write,
    write_drift,
    write_match,
)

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
MIN_SLOWDOWN_SECONDS = 0.5  # below this, a bench difference is timing noise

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
    ctx: typer.Context,
    repo_id: RepoArg,
    snapshot: Annotated[str, typer.Option(help="head or pre_ai.")] = "head",
    workers: WorkersOpt = None,
    no_cache: Annotated[bool, typer.Option("--no-cache", help="Ignore the parse cache.")] = False,
    no_judge: Annotated[bool, typer.Option("--no-judge", help="Skip the LLM judge.")] = False,
    use_judge: Annotated[
        bool, typer.Option("--judge", help="Use the CHECK24 Codex judge.")
    ] = False,
    out: Annotated[Path, typer.Option(help="Results directory.")] = RESULTS,
    corpus: CorpusOpt = CORPUS,
) -> None:
    """Run the pipeline and write results/<repo>/<sha>/{analysis,references}.json."""
    if no_judge and use_judge:
        raise typer.BadParameter("Choose either --judge or --no-judge.")
    judge = None if no_judge else ctx.find_object(Judge)
    if use_judge and judge is None:
        try:
            judge = replace(
                load_judge(CACHE / "judge-check24.sqlite", dotenv=CACHE.parent / ".env"),
                warn=_judge_warning,
            )
        except GatewayError as exc:
            _judge_warning(str(exc))
        except sqlite3.Error:
            _judge_warning("The local judge database is unavailable.")
    parse_cache = None if no_cache else CACHE / "parse"
    if repo_id.startswith("fixture-"):
        fixture = repo_id.removeprefix("fixture-")
        directory = FIXTURES / fixture
        if (
            not fixture
            or Path(fixture).name != fixture
            or fixture in (".", "..")
            or not directory.is_dir()
        ):
            raise typer.BadParameter(f"Unknown fixture {repo_id!r}.")
        if snapshot != "head":
            raise typer.BadParameter("Fixtures support only the head snapshot.")
        run = analyze_directory(
            directory, repo_id, workers=workers, parse_cache=parse_cache, judge=judge
        )
    else:
        run = analyze(
            _repo(corpus, repo_id),
            snapshot_name=_snapshot(snapshot),
            workers=workers,
            parse_cache=parse_cache,
            judge=judge,
        )
    path = write(run, out)
    _report(run)
    typer.echo(f"  wrote {path}")


def _judge_warning(message: str) -> None:
    typer.echo(f"Judge: {message}", err=True)


@app.command("explain-serve")
def explain_serve(out: Annotated[Path, typer.Option(help="Results directory.")] = RESULTS) -> None:
    """Serve on-click explanations to the local viewer."""
    try:
        judge = replace(
            load_judge(CACHE / "judge-check24.sqlite", dotenv=CACHE.parent / ".env"),
            warn=_judge_warning,
        )
    except GatewayError as exc:
        _judge_warning(str(exc))
        raise typer.Exit(code=1) from None
    except sqlite3.Error:
        _judge_warning("The local judge database is unavailable.")
        raise typer.Exit(code=1) from None
    typer.echo("Local explanations listening on 127.0.0.1:8765")
    try:
        serve(Explainer(judge, out))
    except KeyboardInterrupt:
        return


@app.command("onboarding-serve")
def onboarding_serve() -> None:
    """Serve AI onboarding and customized runs to the local viewer."""
    from driftguard.onboarding_server import PORT
    from driftguard.onboarding_server import serve as serve_onboarding

    typer.echo(f"Local onboarding listening on 127.0.0.1:{PORT}")
    try:
        serve_onboarding()
    except KeyboardInterrupt:
        return


@app.command("compare")
def compare_command(
    ctx: typer.Context,
    repo_id: RepoArg,
    workers: WorkersOpt = None,
    no_judge: Annotated[bool, typer.Option("--no-judge", help="Skip the LLM judge.")] = False,
    out: Annotated[Path, typer.Option(help="Results directory.")] = RESULTS,
    corpus: CorpusOpt = CORPUS,
) -> None:
    """D6 bonus: analyse pre_ai and head alike, match their nodes (renames followed)
    and classify the drift.

    Writes both result folders and results/<repo>/<head>/{match,drift}-<pre_ai>.json.
    """
    judge = None if no_judge else ctx.find_object(Judge)
    result = compare(_repo(corpus, repo_id), workers=workers, judge=judge)
    for run in (result.pre_ai, result.head):
        write(run, out)
        _report(run)
    m = result.match
    old_classes = sum(1 for n in result.pre_ai.graph.nodes if n.level == "class")
    matched = sum(1 for k in m.nodes if k.startswith("class:"))
    typer.echo(
        f"match: {len(m.files):,} files ({len(m.renamed):,} renamed), "
        f"{matched:,}/{old_classes:,} pre_ai classes matched, "
        f"{len(m.added):,} nodes added, {len(m.removed):,} removed"
    )
    before = {c.language: c.coverage.ratio for c in result.pre_ai.analysis.meta.coverage}
    for c in result.head.analysis.meta.coverage:  # D6: disclose coverage changes
        typer.echo(f"  coverage {c.language}: {before.get(c.language)} -> {c.coverage.ratio}")
    typer.echo(f"  wrote {write_match(result, out)}")
    for v in result.drift.verdicts:  # D6.3
        rates = ", ".join(
            f"{m.name} {m.before:g} -> {m.after:g} ({m.unit}) {m.trend}" for m in v.measures
        )
        typer.echo(f"  drift {v.dimension}: {v.verdict} ({rates})")
    typer.echo(f"  wrote {write_drift(result, out)}")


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
    target: Annotated[str, typer.Argument(help="Repo id, or fixture-<name> for fixtures/<name>.")],
    cold: Annotated[bool, typer.Option(help="Run with an empty parse cache.")] = True,
    warm: Annotated[bool, typer.Option(help="Run again on the warm cache.")] = True,
    workers: WorkersOpt = None,
    compare: Annotated[
        Path | None, typer.Option(help="Baseline bench JSON to compare the cold run with.")
    ] = None,
    max_regression: Annotated[
        float, typer.Option(help="Allowed cold slowdown against --compare (0.30 = 30%).")
    ] = 0.30,
    out: Annotated[Path, typer.Option(help="Where the bench JSON is written.")] = RESULTS / "bench",
    corpus: CorpusOpt = CORPUS,
) -> None:
    """Time the pipeline against the budget (PLAN 3.5); exit 1 when over it.

    Cold = empty parse cache (a corpus clone is reused: cloning is network time).
    """
    baseline = _load_bench(compare)
    record: dict[str, object] = {"target": target}
    failed = False
    with tempfile.TemporaryDirectory(prefix="driftguard-bench-") as tmp:
        cache = Path(tmp)
        for name, wanted in (("cold", cold), ("warm", warm)):
            if not wanted:
                continue
            run = _run_target(target, corpus, parse_cache=cache, workers=workers)
            timings = run.analysis.meta.timings
            assert timings is not None
            lines = sum(lang.lines for lang in run.analysis.meta.languages)
            budget = COLD_SECONDS_PER_MLOC * lines / 1e6 if name == "cold" else WARM_SECONDS
            ok = timings.total <= max(budget, 1.0)  # tiny inputs: process start dominates
            failed |= not ok
            stages = " ".join(f"{k}={v:.2f}s" for k, v in timings.stages.items())
            typer.echo(
                f"{target} {name}: {timings.total:.2f}s (budget {budget:.1f}s, "
                f"{'ok' if ok else 'OVER'}) {lines:,} lines; {stages}"
            )
            record["sha"] = run.analysis.meta.sha
            record[name] = {
                "total": round(timings.total, 3),
                "budget": round(budget, 3),
                "lines": lines,
                "stages": {k: round(v, 3) for k, v in timings.stages.items()},
                "parse_cache_hits": run.parse_cache_hits,
            }
    if compare is not None:
        failed |= not _within_baseline(record, baseline, compare, max_regression)
    out.mkdir(parents=True, exist_ok=True)
    (out / f"{target}.json").write_bytes(
        orjson.dumps(record, option=orjson.OPT_SORT_KEYS | orjson.OPT_INDENT_2)
    )
    if failed:
        raise typer.Exit(code=1)


@app.command()
def determinism(
    repo_id: Annotated[str | None, typer.Argument(help="Repo id from corpus.yaml.")] = None,
    all_fixtures: Annotated[
        bool, typer.Option("--all-fixtures", help="Every directory under fixtures/.")
    ] = False,
    runs: Annotated[int, typer.Option(min=2, help="Runs; the last uses 1 parse worker.")] = 3,
    out: Annotated[Path, typer.Option(help="Results directory for stability.json.")] = RESULTS,
    corpus: CorpusOpt = CORPUS,
) -> None:
    """Stages 1-5 must be byte-identical across runs (PLAN 7): empty parse cache
    each run, and a different worker count on the last one. Exit 1 if not.

    For a corpus repo, writes results/<repo>/<sha>/stability.json (the viewer's
    stability %)."""
    if all_fixtures == (repo_id is not None):
        raise typer.BadParameter("give a repo id or --all-fixtures (not both)")
    targets = (
        [f"fixture-{d.name}" for d in sorted(FIXTURES.iterdir()) if d.is_dir()]
        if all_fixtures
        else [repo_id or ""]
    )
    if not targets:
        raise typer.BadParameter(f"no fixtures under {FIXTURES}")
    different = [t for t in targets if not _deterministic(t, corpus, runs, out)]
    typer.echo("identical" if not different else f"DIFFERENT: {', '.join(different)}")
    if different:
        raise typer.Exit(code=1)


def _deterministic(target: str, corpus: Path, runs: int, out: Path) -> bool:
    records: list[dict[str, object]] = []
    keys: list[tuple[str, bytes]] = []
    run: Run | None = None
    for i in range(runs):
        workers = 1 if i == runs - 1 else None
        with tempfile.TemporaryDirectory(prefix="driftguard-det-") as tmp:
            run = _run_target(target, corpus, parse_cache=Path(tmp), workers=workers)
        keys.append((run.hash, dumps(run.references)))
        records.append(
            {"workers": workers or "all", "hash": run.hash, "ranking": list(run.analysis.ranking)}
        )
        typer.echo(f"{target} run {i + 1} (workers={workers or 'all'}): {run.hash[:16]}")
    if run is not None and not target.startswith("fixture-"):
        meta = run.analysis.meta
        identical = sum(k == keys[0] for k in keys)
        stability = {
            "repo": meta.repo,
            "sha": meta.sha,
            "runs": records,
            "identical_runs": identical,  # byte-identical analysis + references to run 1
            "stability": round(identical / len(keys), 6),
            "top5_identical": all(r["ranking"] == records[0]["ranking"] for r in records),
        }
        path = out / meta.repo / meta.sha / "stability.json"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(orjson.dumps(stability, option=orjson.OPT_SORT_KEYS | orjson.OPT_INDENT_2))
        typer.echo(f"  wrote {path}")
    return len(set(keys)) == 1


def _run_target(target: str, corpus: Path, *, parse_cache: Path, workers: int | None) -> Run:
    if target.startswith("fixture-"):
        directory = FIXTURES / target.removeprefix("fixture-")
        if not directory.is_dir():
            raise typer.BadParameter(f"no fixture directory {directory}")
        return analyze_directory(directory, target, parse_cache=parse_cache, workers=workers)
    return analyze(_repo(corpus, target), parse_cache=parse_cache, workers=workers)


def _load_bench(path: Path | None) -> dict[str, object] | None:
    if path is None or not path.is_file():
        return None
    data: object = orjson.loads(path.read_bytes())
    return cast("dict[str, object]", data) if isinstance(data, dict) else None


def _within_baseline(
    record: dict[str, object],
    baseline: dict[str, object] | None,
    path: Path,
    max_regression: float,
) -> bool:
    now, before = record.get("cold"), (baseline or {}).get("cold")
    if not isinstance(now, dict) or not isinstance(before, dict):
        typer.echo(f"no cold baseline at {path}: recorded this run, nothing to compare")
        return True
    new = float(cast("dict[str, float]", now)["total"])
    old = float(cast("dict[str, float]", before)["total"])
    slowdown = (new - old) / old if old else 0.0
    # tiny inputs run in milliseconds: only a real slowdown can fail the gate
    ok = slowdown <= max_regression or new - old < MIN_SLOWDOWN_SECONDS
    typer.echo(
        f"cold {new:.2f}s vs baseline {old:.2f}s: {slowdown:+.0%} "
        f"({'ok' if ok else f'OVER the {max_regression:.0%} limit'})"
    )
    return ok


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

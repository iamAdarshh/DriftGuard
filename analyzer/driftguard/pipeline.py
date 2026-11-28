"""`driftguard analyze`: stages 1-3 and 7 for one repo and snapshot (PLAN 3).

git (clone, snapshot, 12-month history) -> parse (pass 1, cached) -> resolve
(pass 2) -> model (modules, graph, roles, coverage, activity, layout) ->
analyse (detectors: a hook, Iva) -> emit. The LLM judge (Anmol) runs after this,
on the emitted findings, and never changes them.

Every stage's wall time goes into `meta.timings`, the only part of the output
besides `generated_at` that may differ between runs.
"""

import hashlib
import time
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Protocol

import msgspec
import orjson

from driftguard import __version__, schema
from driftguard.config import RepoConfig, Snapshots
from driftguard.emit.writer import (
    analysis_hash,
    to_analysis,
    to_coverage,
    to_references,
    write_results,
)
from driftguard.git.history import HISTORY_MONTHS, read_history
from driftguard.git.paths import PathFilter
from driftguard.git.repo import (
    AI_CUTOFF,
    committed_date,
    ensure_clone,
    last_commit_before,
    months_before,
    renamed_paths,
    snapshot,
    snapshot_sources,
)
from driftguard.model.activity import node_activity
from driftguard.model.graph import build_graph
from driftguard.model.layout import LAYOUT_VERSION, compute_layout
from driftguard.model.match import SnapshotMatch, match_snapshots
from driftguard.model.modules import build_modules, group_coverage, module_coverage
from driftguard.model.roles import ROLE_RULES_VERSION
from driftguard.model.types import History, ModelGraph, Snapshot
from driftguard.parse.config import index_configs
from driftguard.parse.driver import BRANCH_RULES, parse_sources, parser_fingerprint
from driftguard.parse.resolve.common import coverage
from driftguard.parse.resolve.java import resolve_java
from driftguard.parse.resolve.typescript import resolve_typescript

if TYPE_CHECKING:
    from collections.abc import Callable, Sequence

    from driftguard.judge.service import Judge
    from driftguard.model.modules import ModuleMap
    from driftguard.model.types import Language, ParsedFile, ResolvedRef
    from driftguard.parse.config import ConfigIndex

ROOT = Path(__file__).resolve().parents[2]  # the repository checkout
CORPUS = ROOT / "corpus" / "corpus.yaml"
RESULTS = ROOT / "results"
CACHE = ROOT / ".cache"
FIXTURES = ROOT / "fixtures"
JSON_OPTIONS = orjson.OPT_SORT_KEYS | orjson.OPT_INDENT_2
FIXTURE_DATE = "2026-01-01T00:00:00+00:00"  # fixtures have no git history
COVERAGE_TARGETS: dict[Language, float] = {"java": 0.95, "typescript": 0.90}  # D1
# One clone serves both snapshots: pre_ai's window starts 12 months before 2025-03-01.
CLONE_SINCE = months_before(AI_CUTOFF, HISTORY_MONTHS + 1)

type ReadBlob = Callable[[str, str], bytes | None]  # (snapshot SHA, repo path)


@dataclass(frozen=True, slots=True)
class AnalysisContext:
    """Everything a detector may use (Iva). Read-only."""

    repo: RepoConfig
    graph: ModelGraph
    modules: ModuleMap
    files: Sequence[ParsedFile]
    refs: Sequence[ResolvedRef]
    history: History
    read_blob: ReadBlob


class Analyse(Protocol):
    """Stage 4-5 hook: findings (any order) and the Top-5 ranking (D8)."""

    def __call__(
        self, context: AnalysisContext
    ) -> tuple[Sequence[schema.Finding], Sequence[str]]: ...


def no_findings(context: AnalysisContext) -> tuple[Sequence[schema.Finding], Sequence[str]]:
    del context
    return (), ()


@dataclass(slots=True)
class Run:
    analysis: schema.Analysis
    references: schema.ReferenceTable
    graph: ModelGraph  # internal model, for snapshot matching (D6)
    parse_cache_hits: int
    stages: dict[str, float] = field(default_factory=dict[str, float])

    @property
    def hash(self) -> str:
        return analysis_hash(self.analysis)


@dataclass(frozen=True, slots=True)
class _Inputs:
    """Stage 1 output: one snapshot's analysed sources, build configs and history."""

    snap: Snapshot
    include: PathFilter
    sources: dict[str, bytes]
    configs: ConfigIndex
    history: History


def analyze(
    repo: RepoConfig,
    *,
    snapshot_name: schema.SnapshotName = "head",
    clones: Path = CACHE / "repos",
    parse_cache: Path | None = CACHE / "parse",
    workers: int | None = None,
    analyse: Analyse = no_findings,
    judge: Judge | None = None,
) -> Run:
    """Analyse a corpus repo at a pinned snapshot (clone reused across runs)."""
    start = time.perf_counter()
    pinned = [s for s in (repo.snapshots.head, repo.snapshots.pre_ai) if s]
    checkout = ensure_clone(repo.url, clones / repo.id, shallow_since=CLONE_SINCE, need=pinned)
    sha = _snapshot_sha(checkout, repo, snapshot_name)
    snap = snapshot(checkout, snapshot_name, sha)
    include = PathFilter(repo.exclude)
    since = months_before(committed_date(snap), HISTORY_MONTHS)
    inputs = _Inputs(
        snap=snap,
        include=include,
        sources=dict(snapshot_sources(checkout, sha, include)),
        configs=index_configs(snapshot_sources(checkout, sha, include.config)),
        history=read_history(checkout, sha, since=since, include=include),
    )
    return _analyze(repo, inputs, time.perf_counter() - start, parse_cache, workers, analyse, judge)


def analyze_directory(
    path: Path,
    repo_id: str,
    *,
    parse_cache: Path | None = None,
    workers: int | None = None,
    analyse: Analyse = no_findings,
) -> Run:
    """Analyse a plain directory (fixtures: no git, so no history).

    The snapshot id is a digest of the analysed files and their contents, so
    evidence still names a stable 40-hex "SHA" and identical trees hash alike.
    """
    start = time.perf_counter()
    include = PathFilter()
    files = sorted((p.relative_to(path).as_posix(), p) for p in path.rglob("*") if p.is_file())
    sources = {rel: p.read_bytes() for rel, p in files if include(rel)}
    configs = [(rel, p.read_bytes()) for rel, p in files if include.config(rel)]
    digest = hashlib.sha1(usedforsecurity=False)
    for rel, data in sorted([*sources.items(), *configs]):
        digest.update(f"{rel}\0{len(data)}\0".encode())
        digest.update(data)
    sha = digest.hexdigest()
    # Repo-relative, never an absolute path: the output must be byte-identical on
    # every machine and must not carry a local home folder.
    try:
        url = path.resolve().relative_to(ROOT).as_posix()
    except ValueError:
        url = path.name
    repo = RepoConfig(
        id=repo_id,
        url=url,
        role="robustness",
        snapshots=Snapshots(head=sha),
        languages=("java", "typescript"),
    )
    inputs = _Inputs(
        snap=Snapshot(name="head", sha=sha, committed_at=FIXTURE_DATE),
        include=include,
        sources=sources,
        configs=index_configs(configs),
        history=History(
            since=FIXTURE_DATE[:10],
            until_sha=sha,
            commits=(),
            churn=(),
            renames=(),
            excluded_bulk=0,
            excluded_bot=0,
        ),
    )
    return _analyze(repo, inputs, time.perf_counter() - start, parse_cache, workers, analyse)


def _analyze(
    repo: RepoConfig,
    inputs: _Inputs,
    git_seconds: float,
    parse_cache: Path | None,
    workers: int | None,
    analyse: Analyse,
    judge: Judge | None = None,
) -> Run:
    """Stages 2-7 on loaded inputs."""
    stages: dict[str, float] = {"git": git_seconds}
    clock = time.perf_counter()

    def lap(stage: str) -> None:
        nonlocal clock
        now = time.perf_counter()
        stages[stage] = now - clock
        clock = now

    snap, include, sources, configs, history = (
        inputs.snap,
        inputs.include,
        inputs.sources,
        inputs.configs,
        inputs.history,
    )
    sha, snapshot_name = snap.sha, snap.name

    # 2. parse (pass 1)
    parsed = parse_sources(sources.items(), cache_dir=parse_cache, workers=workers)
    files = parsed.files
    lap("parse")

    # 3a. resolve (pass 2)
    refs = sorted(
        resolve_java([f for f in files if f.language == "java"])
        + resolve_typescript([f for f in files if f.language == "typescript"], configs),
        key=lambda r: r.id,
    )
    lap("resolve")

    # 3b. model
    modules = build_modules(repo, files, configs)
    graph = build_graph(snap, files, refs, modules)
    per_module = module_coverage(refs, modules)
    node_coverage = {**per_module, **group_coverage(per_module, modules)}
    layout = compute_layout(graph)
    activity = node_activity(graph, history)
    lap("model")

    # 4-5. analyse (detectors + ranking, Iva)
    def read_blob(blob_sha: str, path: str) -> bytes | None:
        return sources.get(path) if blob_sha == sha else None

    context = AnalysisContext(repo, graph, modules, files, refs, history, read_blob)
    findings, ranking = analyse(context)
    lap("analyse")

    # 7. emit (validated contract)
    lines = sum(f.loc for f in files)
    meta = schema.Meta(
        repo=repo.id,
        url=repo.url,
        snapshot=snapshot_name,
        sha=sha,
        committed_at=snap.committed_at,
        tool_version=f"{__version__}+{ROLE_RULES_VERSION}+{LAYOUT_VERSION}",
        parser_fingerprint=parser_fingerprint(),
        branch_rules={"java": BRANCH_RULES["java"], "typescript": BRANCH_RULES["typescript"]},
        excludes=include.patterns,
        languages=_language_stats(files),
        history=schema.HistoryStats(
            since=history.since,
            commits=sum(not c.is_bot for c in history.commits),
            excluded_bulk=history.excluded_bulk,
            excluded_bot=history.excluded_bot,
        ),
        coverage=_language_coverage(files, refs),
    )
    analysis = to_analysis(
        generated_at=datetime.now(UTC).isoformat(timespec="seconds"),
        meta=meta,
        graph=graph,
        modules=modules,
        coverage=node_coverage,
        layout=layout,
        activity=activity,
        findings=sorted(findings, key=_rank_order(ranking)),
        ranking=ranking,
    )
    references = to_references(repo.id, sha, refs, graph)
    lap("emit")

    total = sum(stages.values())
    timings = schema.Timings(
        stages=stages, total=total, lines_per_second=lines / total if total else 0.0
    )
    analysis = analysis.model_copy(update={"meta": meta.model_copy(update={"timings": timings})})
    if judge is not None:
        analysis = judge.enrich(analysis, references, sources.get, history)
    return Run(analysis, references, graph, parsed.cache_hits, stages)


def write(run: Run, results: Path = RESULTS) -> Path:
    """`results/<repo>/<sha>/`: both files, written atomically."""
    out = results / run.analysis.meta.repo / run.analysis.meta.sha
    write_results(out, run.analysis, run.references)
    return out


@dataclass(frozen=True, slots=True)
class Comparison:
    """D6 bonus input: both snapshots analysed alike, and how their nodes match."""

    pre_ai: Run
    head: Run
    match: SnapshotMatch


def compare(
    repo: RepoConfig,
    *,
    clones: Path = CACHE / "repos",
    parse_cache: Path | None = CACHE / "parse",
    workers: int | None = None,
    analyse: Analyse = no_findings,
) -> Comparison:
    """Analyse `pre_ai` and `head` with the same code and settings (equally long
    history windows, each anchored to its own snapshot), then match their nodes
    with renames followed."""
    runs = {
        name: analyze(
            repo,
            snapshot_name=name,
            clones=clones,
            parse_cache=parse_cache,
            workers=workers,
            analyse=analyse,
        )
        for name in ("pre_ai", "head")
    }
    old, new = runs["pre_ai"], runs["head"]
    renames = renamed_paths(
        clones / repo.id, old.analysis.meta.sha, new.analysis.meta.sha, PathFilter(repo.exclude)
    )
    return Comparison(old, new, match_snapshots(old.graph, new.graph, renames))


def write_match(comparison: Comparison, results: Path = RESULTS) -> Path:
    """`results/<repo>/<head sha>/match-<pre_ai sha>.json`, for the drift stage."""
    meta = comparison.head.analysis.meta
    path = results / meta.repo / meta.sha / f"match-{comparison.match.old_sha}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(orjson.dumps(msgspec.to_builtins(comparison.match), option=JSON_OPTIONS))
    return path


# ------------------------------------------------------------------ internals


def _snapshot_sha(checkout: Path, repo: RepoConfig, name: schema.SnapshotName) -> str:
    if name == "head":
        return repo.snapshots.head
    return repo.snapshots.pre_ai or last_commit_before(checkout, repo.snapshots.head)


def _language_stats(files: Sequence[ParsedFile]) -> tuple[schema.LanguageStats, ...]:
    stats: dict[Language, tuple[int, int]] = {}
    for f in files:
        count, lines = stats.get(f.language, (0, 0))
        stats[f.language] = (count + 1, lines + f.loc)
    return tuple(
        schema.LanguageStats(language=lang, files=count, lines=lines)
        for lang, (count, lines) in sorted(stats.items())
    )


def _language_coverage(
    files: Sequence[ParsedFile], refs: Sequence[ResolvedRef]
) -> tuple[schema.LanguageCoverage, ...]:
    language_of: dict[str, Language] = {f.path: f.language for f in files}
    by_language: dict[Language, list[ResolvedRef]] = {
        lang: [] for lang in set(language_of.values())
    }
    for r in refs:
        by_language[language_of[r.file]].append(r)
    return tuple(
        schema.LanguageCoverage(
            language=lang, coverage=to_coverage(coverage(rs)), target=COVERAGE_TARGETS[lang]
        )
        for lang, rs in sorted(by_language.items())
    )


def _rank_order(ranking: Sequence[str]) -> Callable[[schema.Finding], tuple[int, str]]:
    position = {fid: i for i, fid in enumerate(ranking)}
    return lambda f: (position.get(f.id, len(position)), f.id)

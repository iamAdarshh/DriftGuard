"""`driftguard analyze`: stages 1-5 and 7 for one repo and snapshot (PLAN 3).

git (clone, snapshot, 12-month history) -> parse (pass 1, cached) -> resolve
(pass 2) -> model (modules, graph, roles, coverage, activity, layout) ->
analyse (registered detectors and ranking) -> emit. The LLM judge runs after this,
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
from driftguard.analyse.registry import analyse_findings
from driftguard.config import RepoConfig, Snapshots
from driftguard.drift.compute import Drift, compute_drift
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
    committed_date,
    ensure_clone,
    is_repo_path,
    last_commit_before,
    months_before,
    read_path,
    renamed_paths,
    snapshot,
    snapshot_sources,
)
from driftguard.model.activity import node_activity
from driftguard.model.graph import build_graph, class_types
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
    from driftguard.model.types import Language, Method, ParsedFile, ResolvedRef
    from driftguard.parse.config import ConfigIndex

ROOT = Path(__file__).resolve().parents[2]  # the repository checkout
CORPUS = ROOT / "corpus" / "corpus.yaml"
RESULTS = ROOT / "results"
CACHE = ROOT / ".cache"
FIXTURES = ROOT / "fixtures"
JSON_OPTIONS = orjson.OPT_SORT_KEYS | orjson.OPT_INDENT_2
FIXTURE_DATE = "2026-01-01T00:00:00+00:00"  # fixtures have no git history
COVERAGE_TARGETS: dict[Language, float] = {"java": 0.95, "typescript": 0.90}  # D1

type ReadBlob = Callable[[str, str], bytes | None]  # (snapshot SHA, repo path)


@dataclass(frozen=True, slots=True)
class AnalysisContext:
    """Everything a detector may use (Iva). Read-only.

    `read_blob(sha, path)` returns any file at the analysed snapshot, analysed
    or not (rule documents such as Artemis's guidelines or n8n's `AGENTS.md`,
    baselines), and None for other SHAs or missing paths.
    """

    repo: RepoConfig
    graph: ModelGraph
    modules: ModuleMap
    files: Sequence[ParsedFile]
    refs: Sequence[ResolvedRef]
    history: History
    read_blob: ReadBlob
    _by_path: dict[str, ParsedFile] = field(init=False, repr=False, compare=False)
    _by_class: dict[str, tuple[Method, ...]] = field(init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        object.__setattr__(self, "_by_path", {f.path: f for f in self.files})
        by_class: dict[str, tuple[Method, ...]] = {}
        for node_id, f, i in class_types(self.files):
            decls = f.types if i < 0 else (f.types[i],)
            found = [m for decl in decls for m in decl.methods]
            by_class[node_id] = tuple(sorted(found, key=_method_order))
        object.__setattr__(self, "_by_class", by_class)

    def file(self, path: str) -> ParsedFile | None:
        """The parsed file at `path` (a class node's `path`), if it was analysed."""
        return self._by_path.get(path)

    def methods(self, class_id: str) -> tuple[Method, ...]:
        """Methods of a class node, sorted by (start line, end line, name).

        A Java node gets its own top-level type's methods (several types may share
        a file); a TypeScript node gets every function and method in its file.
        """
        return self._by_class.get(class_id, ())

    def branchiest_method(self, class_id: str) -> Method | None:
        """The class node's method with the most branch points (PLAN 4.1 hotspot).

        Its `branches` equals the node's `metrics.complexity_max`. Ties go to the
        earliest method, so the choice is stable.
        """
        return min(
            self.methods(class_id),
            key=lambda m: (-m.branches, *_method_order(m)),
            default=None,
        )


def _method_order(m: Method) -> tuple[int, int, str]:
    return (m.span.start, m.span.end, m.name)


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
    read_other: Callable[[str], bytes | None]  # a file not analysed, at `snap.sha`


def analyze(
    repo: RepoConfig,
    *,
    snapshot_name: schema.SnapshotName = "head",
    clones: Path = CACHE / "repos",
    parse_cache: Path | None = CACHE / "parse",
    workers: int | None = None,
    analyse: Analyse = analyse_findings,
    judge: Judge | None = None,
) -> Run:
    """Analyse a corpus repo at a pinned snapshot (clone reused across runs)."""
    start = time.perf_counter()
    pinned = [s for s in (repo.snapshots.head, repo.snapshots.pre_ai) if s]
    # One clone serves both snapshots: pre_ai's history window starts 12 months before the cutoff.
    clone_since = months_before(repo.cutoff, HISTORY_MONTHS + 1)
    checkout = ensure_clone(repo.url, clones / repo.id, shallow_since=clone_since, need=pinned)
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
        read_other=lambda path: read_path(checkout, sha, path),
    )
    return _analyze(repo, inputs, time.perf_counter() - start, parse_cache, workers, analyse, judge)


def analyze_directory(
    path: Path,
    repo_id: str,
    *,
    parse_cache: Path | None = None,
    workers: int | None = None,
    analyse: Analyse = analyse_findings,
    judge: Judge | None = None,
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
        read_other=lambda rel: _read_in(path, rel),
    )
    return _analyze(repo, inputs, time.perf_counter() - start, parse_cache, workers, analyse, judge)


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
    others: dict[str, bytes | None] = {}

    def read_blob(blob_sha: str, path: str) -> bytes | None:
        if blob_sha != sha:
            return None
        if path in sources:
            return sources[path]
        if path not in others:
            others[path] = inputs.read_other(path)
        return others[path]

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

    if judge is not None:
        analysis = judge.enrich(analysis, references, lambda path: read_blob(sha, path), history)
        lap("judge")
    total = sum(stages.values())
    timings = schema.Timings(
        stages=stages, total=total, lines_per_second=lines / total if total else 0.0
    )
    analysis = analysis.model_copy(update={"meta": meta.model_copy(update={"timings": timings})})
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
    drift: Drift  # D6: measured and classified changes from pre_ai to head


def compare(
    repo: RepoConfig,
    *,
    clones: Path = CACHE / "repos",
    parse_cache: Path | None = CACHE / "parse",
    workers: int | None = None,
    analyse: Analyse = analyse_findings,
    judge: Judge | None = None,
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
            # the current report is judged; pre_ai only feeds the drift stage
            judge=judge if name == "head" else None,
        )
        for name in ("pre_ai", "head")
    }
    old, new = runs["pre_ai"], runs["head"]
    renames = renamed_paths(
        clones / repo.id, old.analysis.meta.sha, new.analysis.meta.sha, PathFilter(repo.exclude)
    )
    match = match_snapshots(old.graph, new.graph, renames)
    checkout = clones / repo.id
    drift = compute_drift(
        old.analysis, new.analysis, match, lambda sha, path: read_path(checkout, sha, path)
    )
    return Comparison(old, new, match, drift)


def write_match(comparison: Comparison, results: Path = RESULTS) -> Path:
    """`results/<repo>/<head sha>/match-<pre_ai sha>.json`, for the drift stage."""
    meta = comparison.head.analysis.meta
    path = results / meta.repo / meta.sha / f"match-{comparison.match.old_sha}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(orjson.dumps(msgspec.to_builtins(comparison.match), option=JSON_OPTIONS))
    return path


def write_drift(comparison: Comparison, results: Path = RESULTS) -> Path:
    """`results/<repo>/<head sha>/drift-<pre_ai sha>.json`, read by the viewer."""
    meta = comparison.head.analysis.meta
    path = results / meta.repo / meta.sha / f"drift-{comparison.match.old_sha}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(orjson.dumps(msgspec.to_builtins(comparison.drift), option=JSON_OPTIONS))
    return path


# ------------------------------------------------------------------ internals


def _snapshot_sha(checkout: Path, repo: RepoConfig, name: schema.SnapshotName) -> str:
    if name == "head":
        return repo.snapshots.head
    return repo.snapshots.pre_ai or last_commit_before(checkout, repo.snapshots.head, repo.cutoff)


def _read_in(root: Path, rel: str) -> bytes | None:
    """A fixture file by repo-relative path, never outside `root`."""
    if not is_repo_path(rel):
        return None
    target = root / rel
    if target.is_symlink() or not target.is_file():
        return None
    return target.read_bytes()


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

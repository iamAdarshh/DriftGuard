"""End to end on a scripted repo: clone -> history -> parse -> resolve -> model -> emit."""

import os
import subprocess
from typing import TYPE_CHECKING

import pytest

from driftguard import schema
from driftguard.config import ModuleGroup, RepoConfig, Snapshots
from driftguard.emit.writer import analysis_hash
from driftguard.pipeline import (
    FIXTURES,
    Analyse,
    AnalysisContext,
    Run,
    analyze,
    analyze_directory,
    write,
)

if TYPE_CHECKING:
    from collections.abc import Sequence
    from pathlib import Path


def _git(repo: Path, *args: str, when: str | None = None) -> str:
    env = {**os.environ, "GIT_CONFIG_NOSYSTEM": "1", "HOME": str(repo)}
    if when is not None:
        env |= {"GIT_AUTHOR_DATE": when, "GIT_COMMITTER_DATE": when}
    done = subprocess.run(["git", *args], cwd=repo, env=env, check=True, capture_output=True)
    return done.stdout.decode().strip()


def _commit(repo: Path, files: dict[str, str], message: str, when: str) -> str:
    for path, content in files.items():
        (repo / path).parent.mkdir(parents=True, exist_ok=True)
        (repo / path).write_text(content)
    _git(repo, "add", "-A")
    _git(repo, "commit", "-q", "-m", message, when=when)
    return _git(repo, "rev-parse", "HEAD")


@pytest.fixture(scope="module")
def source_repo(tmp_path_factory: pytest.TempPathFactory) -> tuple[Path, str]:
    repo = tmp_path_factory.mktemp("origin")
    _git(repo, "init", "-q", "-b", "main")
    _git(repo, "config", "user.email", "dev@example.com")
    _git(repo, "config", "user.name", "Dev")
    _commit(
        repo,
        {
            "api/pom.xml": "<project/>",
            "db/pom.xml": "<project/>",
            "api/src/main/java/acme/api/UserController.java": (
                "package acme.api;\n\nimport acme.db.UserRepository;\n\n"
                "@RestController\npublic class UserController {\n"
                "    private final UserRepository users;\n"
                "    UserController(UserRepository users) { this.users = users; }\n}\n"
            ),
            "db/src/main/java/acme/db/UserRepository.java": (
                "package acme.db;\n\n@Repository\npublic interface UserRepository {}\n"
            ),
            "web/src/user.service.ts": "import { x } from 'lodash';\nexport const y = x;\n",
            "docs/rules.md": "# Rules\n\nNo EntityManager in services.\n",
        },
        "init",
        "2026-06-01T12:00:00Z",
    )
    head = _commit(
        repo,
        {
            "db/src/main/java/acme/db/UserRepository.java": (
                "package acme.db;\n\n@Repository\npublic interface UserRepository {\n"
                "    void save();\n}\n"
            )
        },
        "feat: save users",
        "2026-07-01T12:00:00Z",
    )
    return repo, head


def _config(origin: Path, head: str) -> RepoConfig:
    return RepoConfig(
        id="acme",
        url=f"file://{origin}",
        role="robustness",
        snapshots=Snapshots(head=head),
        languages=("java", "typescript"),
        groups=(
            ModuleGroup(name="backend", paths=("api/**", "db/**")),
            ModuleGroup(name="frontend", paths=("**",)),
        ),
    )


@pytest.fixture(scope="module")
def run(source_repo: tuple[Path, str], tmp_path_factory: pytest.TempPathFactory) -> Run:
    origin, head = source_repo
    tmp = tmp_path_factory.mktemp("work")
    return analyze(_config(origin, head), clones=tmp / "clones", parse_cache=tmp / "parse")


def test_meta(run: Run, source_repo: tuple[Path, str]) -> None:
    meta = run.analysis.meta
    assert (meta.repo, meta.sha, meta.snapshot) == ("acme", source_repo[1], "head")
    assert [(lang.language, lang.files) for lang in meta.languages] == [
        ("java", 2),
        ("typescript", 1),
    ]
    assert meta.history.commits == 2
    java = next(c for c in meta.coverage if c.language == "java")
    assert (java.coverage.ratio, java.target) == (1.0, 0.95)
    assert meta.timings is not None
    assert set(meta.timings.stages) == {"git", "parse", "resolve", "model", "analyse", "emit"}


def test_graph_roles_activity_and_layout(run: Run) -> None:
    nodes = {n.id: n for n in run.analysis.nodes}
    controller = nodes["class:acme.api.UserController"]
    assert controller.role == "controller"
    assert nodes["class:acme.db.UserRepository"].role == "repository"
    assert nodes["class:web/src/user.service.ts"].role == "service"
    assert nodes["module:api"].role is None  # roles are for classes only
    assert nodes["class:acme.db.UserRepository"].metrics.commits == 2
    assert nodes["class:acme.api.UserController"].metrics.commits == 1
    assert nodes["group:backend"].metrics.commits == 2  # distinct, not summed
    assert nodes["module:api"].position is not None
    assert nodes["module:api"].coverage is not None
    assert controller.position is None
    edges = {e.id: e for e in run.analysis.edges}
    module_edge = edges["module:api->module:db"]
    assert module_edge.source_files == 1
    assert module_edge.kinds == ("import", "type_ref")
    assert run.references.edge_references["module:api->module:db"]


def test_references_table(run: Run) -> None:
    refs = run.references.references
    assert [r.id for r in refs] == sorted(r.id for r in refs)
    lodash = next(r for r in refs if r.target_text.startswith("lodash"))
    assert lodash.status == "external"
    assert lodash.evidence.file == "web/src/user.service.ts"


def test_deterministic_across_runs_caches_and_workers(
    run: Run, source_repo: tuple[Path, str], tmp_path: Path
) -> None:
    origin, head = source_repo
    again = analyze(
        _config(origin, head), clones=tmp_path / "c", parse_cache=tmp_path / "p", workers=1
    )
    assert again.hash == run.hash
    assert again.references == run.references


def test_write_round_trips_through_the_contract(run: Run, tmp_path: Path) -> None:
    out = write(run, tmp_path)
    assert out == tmp_path / "acme" / run.analysis.meta.sha
    loaded = schema.Analysis.model_validate_json((out / "analysis.json").read_bytes())
    assert loaded == run.analysis
    table = schema.ReferenceTable.model_validate_json((out / "references.json").read_bytes())
    assert table == run.references


def test_hash_ignores_only_the_excluded_fields(run: Run) -> None:
    a = run.analysis
    meta = a.meta.model_copy(update={"timings": None})
    clock_only = a.model_copy(update={"generated_at": "1999-01-01T00:00:00+00:00", "meta": meta})
    assert analysis_hash(clock_only) == analysis_hash(a)
    renamed = a.model_copy(update={"meta": a.meta.model_copy(update={"url": "elsewhere"})})
    assert analysis_hash(renamed) != analysis_hash(a)


def test_fixture_url_is_repo_relative(tmp_path: Path) -> None:
    """No absolute local path in the output: identical on every machine (non-negotiable 1)."""
    assert (
        analyze_directory(FIXTURES / "clean-chain", "clean-chain").analysis.meta.url
        == "fixtures/clean-chain"
    )
    outside = tmp_path / "loose"
    outside.mkdir()
    (outside / "A.java").write_text("class A {}\n")
    assert analyze_directory(outside, "loose").analysis.meta.url == "loose"


def _capture(seen: list[AnalysisContext]) -> Analyse:
    def hook(context: AnalysisContext) -> tuple[Sequence[schema.Finding], Sequence[str]]:
        seen.append(context)
        return (), ()

    return hook


def test_read_blob_serves_rule_documents_at_the_snapshot(
    source_repo: tuple[Path, str], tmp_path: Path
) -> None:
    """Detectors cite rule documents that are not analysed sources (PLAN 4.1, D3)."""
    origin, head = source_repo
    seen: list[AnalysisContext] = []
    analyze(
        _config(origin, head), clones=tmp_path / "clones", parse_cache=None, analyse=_capture(seen)
    )
    (context,) = seen
    read = context.read_blob
    assert read(head, "docs/rules.md") == b"# Rules\n\nNo EntityManager in services.\n"
    java = "api/src/main/java/acme/api/UserController.java"
    source = read(head, java)
    assert source is not None and b"class UserController" in source
    assert read(head, "docs/missing.md") is None
    assert read(head, "../outside") is None
    assert read("0" * 40, "docs/rules.md") is None  # only the analysed snapshot


def test_read_blob_on_fixtures_reads_the_folder(tmp_path: Path) -> None:
    seen: list[AnalysisContext] = []
    run = analyze_directory(
        FIXTURES / "artemis-entity-manager", "artemis-entity-manager", analyse=_capture(seen)
    )
    (context,) = seen
    guide = context.read_blob(run.analysis.meta.sha, "docs/server-guidelines.md")
    assert guide is not None and b"EntityManager" in guide
    assert context.read_blob(run.analysis.meta.sha, "../clean-chain/expected.json") is None


def test_methods_per_class_node(tmp_path: Path) -> None:
    """Two top-level Java types in one file keep their own methods (hotspot input)."""
    (tmp_path / "Two.java").write_text(
        "package p;\n"
        "public class Two {\n"
        "  int flat() { return 1; }\n"
        "  int busy(int x) { if (x > 0) { return 1; } if (x < 0) { return 2; } return 0; }\n"
        "}\n"
        "class Helper {\n"
        "  int one(int x) { if (x > 0) { return 1; } return 0; }\n"
        "  int two(int x) { if (x > 1) { return 1; } return 0; }\n"
        "}\n"
    )
    (tmp_path / "web.ts").write_text(
        "export function a(x: number) { return x > 0 ? 1 : 0; }\n"
        "export const b = (x: number) => x;\n"
    )
    seen: list[AnalysisContext] = []
    analyze_directory(tmp_path, "two", analyse=_capture(seen))
    (context,) = seen
    assert [m.name for m in context.methods("class:p.Two")] == ["flat", "busy"]
    assert [m.name for m in context.methods("class:p.Helper")] == ["one", "two"]
    busy = context.branchiest_method("class:p.Two")
    assert busy is not None and (busy.name, busy.span.start) == ("busy", 4)
    tie = context.branchiest_method("class:p.Helper")
    assert tie is not None and tie.name == "one"  # equal branches: the earliest wins
    assert [m.name for m in context.methods("class:web.ts")] == ["a", "b"]
    assert context.methods("class:missing") == ()
    assert context.branchiest_method("class:missing") is None
    assert context.file("web.ts") is not None and context.file("nope.ts") is None
    # the same numbers the graph reports for each class node
    for node in context.graph.nodes:
        if node.level != "class":
            continue
        methods = context.methods(node.id)
        top = context.branchiest_method(node.id)
        assert len(methods) == node.metrics.methods
        assert (top.branches if top else 0) == node.metrics.complexity_max

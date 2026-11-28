from datetime import date
from typing import TYPE_CHECKING

import pytest

from driftguard.git.paths import PathFilter
from driftguard.git.repo import (
    ensure_clone,
    has_commit,
    is_repo_path,
    last_commit_before,
    list_files,
    months_before,
    read_blobs,
    read_path,
    renamed_paths,
    snapshot,
    snapshot_sources,
)
from driftguard.git.run import GitError, git_text

if TYPE_CHECKING:
    from pathlib import Path

    from tests.git.conftest import Scripted


def test_path_filter_defaults() -> None:
    include = PathFilter(("**/legacy/**",))
    assert include("src/main/java/A.java")
    assert include("web/app/x.ts")
    assert not include("README.md")
    assert not include("node_modules/lib/index.ts")
    assert not include("web/node_modules/lib/index.ts")
    assert not include("src/main/resources/templates/java/Main.java")
    assert include("web/types/global.d.ts")  # resolvable target (D1)
    assert not include("src/legacy/Old.java")


@pytest.mark.parametrize(
    "path",
    [
        "src/test/java/de/tum/FooTest.java",
        "src/test/javascript/spec/foo.spec.ts",
        "packages/cli/test/integration/a.ts",
        "testsuite/integration/src/main/java/A.java",
        "web/app/foo/foo.component.spec.ts",
        "packages/core/src/__tests__/x.test.ts",
        "packages/nodes/fixtures/sample.ts",
        "src/test/playwright/e2e/login.spec.ts",
    ],
)
def test_tests_and_fixtures_excluded_by_default(path: str) -> None:
    assert not PathFilter()(path)


def test_production_classes_named_like_tests_are_kept() -> None:
    assert PathFilter()("src/main/java/de/tum/verification/SeededStructuralTests.java")


def test_path_filter_without_defaults() -> None:
    assert PathFilter(defaults=False)("node_modules/lib/index.ts")


@pytest.mark.parametrize(
    ("day", "months", "expected"),
    [
        (date(2026, 11, 28), 24, date(2024, 11, 28)),
        (date(2026, 11, 28), 12, date(2025, 11, 28)),
        (date(2024, 3, 31), 1, date(2024, 2, 29)),
        (date(2025, 3, 31), 1, date(2025, 2, 28)),
        (date(2026, 1, 15), 13, date(2024, 12, 15)),
    ],
)
def test_months_before(day: date, months: int, expected: date) -> None:
    assert months_before(day, months) == expected


def test_read_path_reads_any_file_at_a_commit(scripted: Scripted) -> None:
    """Rule documents are not analysed sources, yet detectors cite them (PLAN 4.1)."""
    first = scripted.shas[0]
    assert read_path(scripted.path, first, "docs.md") == b"# docs\n"
    assert read_path(scripted.path, first, "src/a/A.java") is not None
    assert read_path(scripted.path, first, "src/core/A.java") is None  # moved later
    assert read_path(scripted.path, scripted.shas[4], "src/core/A.java") is not None
    assert read_path(scripted.path, first, "src/a") is None  # a tree, not a file
    assert read_path(scripted.path, first, "missing.md") is None


@pytest.mark.parametrize(
    ("path", "ok"),
    [
        ("docs/guide.md", True),
        ("AGENTS.md", True),
        ("", False),
        ("/etc/passwd", False),
        ("../secret", False),
        ("docs/../AGENTS.md", False),
        ("./AGENTS.md", False),
        ("docs//guide.md", False),
        ("docs/\nx", False),
    ],
)
def test_is_repo_path(path: str, ok: bool) -> None:
    assert is_repo_path(path) is ok


def test_snapshots(scripted: Scripted) -> None:
    head = snapshot(scripted.path, "head", "HEAD")
    assert (head.name, head.sha) == ("head", scripted.shas[5])
    assert head.committed_at.startswith("2025-07-01")
    assert last_commit_before(scripted.path, head.sha, date(2025, 3, 1)) == scripted.shas[2]
    with pytest.raises(GitError, match="no commit before"):
        last_commit_before(scripted.path, head.sha, date(2020, 1, 1))


def test_list_files_and_blobs_at_a_snapshot(scripted: Scripted) -> None:
    include = PathFilter()
    old = list_files(scripted.path, scripted.shas[0], include)
    assert [p for p, _ in old] == ["src/a/A.java", "src/a/B.java", "web/x.ts"]
    new_paths = [p for p, _ in list_files(scripted.path, scripted.shas[4], include)]
    assert "src/core/A.java" in new_paths
    assert "src/a/A.java" not in new_paths
    assert len(new_paths) == 63  # A, B, x + 60 generated

    (blob,) = read_blobs(scripted.path, [old[2][1]])
    assert blob == b"export const x = 1;\n"
    assert read_blobs(scripted.path, []) == []


def test_snapshot_sources_reads_historical_content(scripted: Scripted) -> None:
    sources = dict(snapshot_sources(scripted.path, scripted.shas[0], PathFilter()))
    assert sources["web/x.ts"] == b"export const x = 1;\n"
    assert sources["src/a/A.java"].startswith(b"class A {")


def test_ensure_clone_and_pinned_commits(scripted: Scripted, tmp_path: Path) -> None:
    url = scripted.path.as_uri()  # file:// so --shallow-since applies
    dest = ensure_clone(
        url, tmp_path / "clone", shallow_since=date(2024, 1, 1), need=[scripted.shas[2]]
    )
    assert snapshot(dest, "head", "HEAD").sha == scripted.shas[5]
    again = ensure_clone(url, dest, shallow_since=date(2024, 1, 1))  # idempotent
    assert again == dest
    with pytest.raises(GitError, match="pinned commits not in"):
        ensure_clone(url, dest, shallow_since=date(2024, 1, 1), need=["0" * 40])


@pytest.mark.parametrize(
    ("path", "kept"),
    [
        ("src/main/java/de/tum/programming/domain/build/BuildStatus.java", True),
        ("packages/core/src/build/plan.ts", True),
        ("packages/cli/dist/index.ts", False),
        ("build/generated/src/main/java/A.java", False),
        ("services/target/classes/A.java", False),
        ("out/a.ts", False),
    ],
)
def test_build_output_dirs_only_before_src(path: str, kept: bool) -> None:
    assert PathFilter()(path) is kept


def test_ensure_clone_deepens_a_clone_that_is_too_shallow(
    scripted: Scripted, tmp_path: Path
) -> None:
    url = scripted.path.as_uri()
    dest = ensure_clone(url, tmp_path / "clone", shallow_since=date(2025, 5, 1))
    shallow = int(git_text(dest, "rev-list", "--count", "HEAD"))
    ensure_clone(url, dest, shallow_since=date(2025, 5, 1))  # deep enough: no fetch
    assert int(git_text(dest, "rev-list", "--count", "HEAD")) == shallow
    ensure_clone(url, dest, shallow_since=date(2024, 1, 1))  # the pre_ai window needs more
    assert int(git_text(dest, "rev-list", "--count", "HEAD")) > shallow
    assert has_commit(dest, scripted.shas[0])


def test_renamed_paths_between_snapshots(scripted: Scripted) -> None:
    renames = renamed_paths(scripted.path, scripted.shas[1], scripted.shas[4], PathFilter())
    assert renames == {"src/a/A.java": "src/core/A.java"}  # moved and edited
    assert renamed_paths(scripted.path, scripted.shas[3], scripted.shas[4], PathFilter()) == {}

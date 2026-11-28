import os
import subprocess
from typing import TYPE_CHECKING

import orjson
from typer.testing import CliRunner

from driftguard import __version__
from driftguard.cli import _within_baseline, app  # pyright: ignore[reportPrivateUsage]

if TYPE_CHECKING:
    from pathlib import Path

runner = CliRunner()


def test_version() -> None:
    result = runner.invoke(app, ["version"])
    assert result.exit_code == 0
    assert result.stdout.strip() == __version__


def test_analyze_unknown_repo_is_a_usage_error() -> None:
    result = runner.invoke(app, ["analyze", "no-such-repo", "--no-judge"])
    assert result.exit_code == 2


def test_analyze_rejects_unknown_snapshot() -> None:
    result = runner.invoke(app, ["analyze", "n8n", "--snapshot", "yesterday"])
    assert result.exit_code == 2


def test_determinism_over_all_fixtures() -> None:
    result = runner.invoke(app, ["determinism", "--all-fixtures", "--runs", "2"])
    assert result.exit_code == 0, result.stdout
    assert "identical" in result.stdout


def test_determinism_writes_the_stability_record(tmp_path: Path) -> None:
    """The viewer's stability % (DESIGN.md 2.1) comes from this file."""
    origin = tmp_path / "origin"
    (origin / "src/main/java/acme").mkdir(parents=True)
    (origin / "src/main/java/acme/A.java").write_text("package acme;\n\npublic class A {}\n")
    env = {**os.environ, "GIT_CONFIG_NOSYSTEM": "1", "HOME": str(tmp_path)}
    env |= {"GIT_AUTHOR_DATE": "2026-01-01T12:00:00Z", "GIT_COMMITTER_DATE": "2026-01-01T12:00:00Z"}
    for args in (
        ["init", "-q", "-b", "main"],
        ["add", "-A"],
        ["-c", "user.email=d@e.x", "-c", "user.name=D", "commit", "-q", "-m", "init"],
    ):
        subprocess.run(["git", *args], cwd=origin, env=env, check=True, capture_output=True)
    head = subprocess.run(
        ["git", "rev-parse", "HEAD"], cwd=origin, check=True, capture_output=True, text=True
    ).stdout.strip()
    corpus = tmp_path / "corpus.yaml"
    corpus.write_text(
        "repos:\n  - id: acme-stability\n"
        f"    url: file://{origin}\n    role: robustness\n"
        f"    snapshots:\n      head: {head}\n    languages: [java]\n"
    )
    out = tmp_path / "results"
    args = ["determinism", "acme-stability", "--runs", "2", "--corpus", str(corpus)]
    result = runner.invoke(app, [*args, "--out", str(out)])
    assert result.exit_code == 0, result.stdout
    record = orjson.loads((out / "acme-stability" / head / "stability.json").read_bytes())
    assert (record["identical_runs"], record["stability"], record["top5_identical"]) == (
        2,
        1.0,
        True,
    )
    assert [r["workers"] for r in record["runs"]] == ["all", 1]


def test_determinism_needs_exactly_one_target() -> None:
    assert runner.invoke(app, ["determinism"]).exit_code == 2
    assert runner.invoke(app, ["determinism", "n8n", "--all-fixtures"]).exit_code == 2


def test_bench_compares_with_a_baseline(tmp_path: Path) -> None:
    baseline = tmp_path / "base.json"
    out = tmp_path / "bench"  # never write into the repo's results/
    args = ["bench", "fixture-clean-chain", "--no-warm", "--compare", str(baseline)]
    args += ["--out", str(out)]
    baseline.write_text('{"cold": {"total": 1000.0}}')  # much slower: we are within it
    result = runner.invoke(app, args)
    assert result.exit_code == 0, result.stdout
    assert (out / "fixture-clean-chain.json").is_file()
    baseline.write_text('{"cold": {"total": 0.000001}}')  # +huge %, but only milliseconds
    assert runner.invoke(app, args).exit_code == 0


def test_regression_gate_needs_a_real_slowdown(tmp_path: Path) -> None:
    def gate(new: float, old: float) -> bool:
        record: dict[str, object] = {"cold": {"total": new}}
        return _within_baseline(record, {"cold": {"total": old}}, tmp_path, 0.30)

    assert gate(12.0, 10.0)  # +20%
    assert not gate(14.0, 10.0)  # +40% and 4 s
    assert gate(0.03, 0.01)  # +200%, but 20 ms is noise
    assert gate(5.0, 5.0)
    assert _within_baseline({"cold": {"total": 1.0}}, None, tmp_path, 0.30)  # no baseline

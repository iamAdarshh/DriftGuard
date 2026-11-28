from typing import TYPE_CHECKING

from typer.testing import CliRunner

from driftguard import __version__
from driftguard.cli import app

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


def test_determinism_needs_exactly_one_target() -> None:
    assert runner.invoke(app, ["determinism"]).exit_code == 2
    assert runner.invoke(app, ["determinism", "n8n", "--all-fixtures"]).exit_code == 2


def test_bench_compares_with_a_baseline(tmp_path: Path) -> None:
    baseline = tmp_path / "base.json"
    baseline.write_text('{"cold": {"total": 1000.0}}')  # much slower: we are within it
    args = ["bench", "fixture-clean-chain", "--no-warm", "--compare", str(baseline)]
    result = runner.invoke(app, args)
    assert result.exit_code == 0, result.stdout
    baseline.write_text('{"cold": {"total": 0.000001}}')  # impossibly fast baseline
    assert runner.invoke(app, args).exit_code == 1

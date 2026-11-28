from typer.testing import CliRunner

from driftguard import __version__
from driftguard.cli import app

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

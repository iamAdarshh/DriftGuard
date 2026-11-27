from typer.testing import CliRunner

from driftguard import __version__
from driftguard.cli import app

runner = CliRunner()


def test_version() -> None:
    result = runner.invoke(app, ["version"])
    assert result.exit_code == 0
    assert result.stdout.strip() == __version__


def test_analyze_not_implemented_exits_nonzero() -> None:
    result = runner.invoke(app, ["analyze", "fixture-cycle", "--no-judge"])
    assert result.exit_code == 1

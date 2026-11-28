"""DriftGuard command line: `uv run driftguard analyze <repo-id>`."""

from typing import Annotated

import typer

from driftguard import __version__

app = typer.Typer(
    name="driftguard",
    help="Visualise and judge a codebase's maintainability.",
    no_args_is_help=True,
    add_completion=False,
)


@app.callback()
def main() -> None:
    """DriftGuard analyzer."""


@app.command()
def version() -> None:
    """Print the analyzer version."""
    typer.echo(__version__)


@app.command()
def analyze(
    repo_id: Annotated[str, typer.Argument(help="Repo id from corpus/corpus.yaml.")],
    no_judge: Annotated[bool, typer.Option("--no-judge", help="Skip the LLM judge.")] = False,
) -> None:
    """Run the pipeline: git -> parse -> model -> analyse -> drift -> judge -> emit."""
    del repo_id, no_judge
    typer.echo("analyze: pipeline not implemented yet", err=True)
    raise typer.Exit(code=1)

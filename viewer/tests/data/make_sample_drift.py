"""Write a two-snapshot sample (`sample-results/acme-drift/`) for the viewer's Drift tests.

A scripted git repo with three, then four, Maven modules: at pre_ai `b <-> c` is a
cycle; at head `c` no longer uses `b` (cycle broken), `b` now uses `a` (new cycle
`a <-> b`) and a new module `d` uses `a`. Everything is analysed by the real
pipeline (`compare`), then the clone URL is replaced so no local path is kept.
Run from the repo root:

    analyzer/.venv/bin/python viewer/tests/data/make_sample_drift.py
"""

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import orjson

from driftguard.config import ModuleGroup, RepoConfig, Snapshots
from driftguard.pipeline import JSON_OPTIONS, compare, write, write_drift, write_match

OUT = Path(__file__).resolve().parent / "sample-results"
REPO = "acme-drift"
URL = "https://example.invalid/acme-drift"


def _git(repo: Path, *args: str, when: str | None = None) -> str:
    env = {**os.environ, "GIT_CONFIG_NOSYSTEM": "1", "HOME": str(repo)}
    if when is not None:
        env |= {"GIT_AUTHOR_DATE": when, "GIT_COMMITTER_DATE": when}
    done = subprocess.run(
        ["git", *args], cwd=repo, env=env, check=True, capture_output=True
    )
    return done.stdout.decode().strip()


def _java(module: str, name: str, uses: tuple[str, ...] = ()) -> tuple[str, str]:
    imports = "".join(f"import acme.{u.lower()}.{u};\n" for u in uses)
    fields = "".join(f"    private {u} {u.lower()};\n" for u in uses)
    body = f"package acme.{module};\n\n{imports}\npublic class {name} {{\n{fields}}}\n"
    return f"{module}/src/main/java/acme/{module}/{name}.java", body


def _commit(repo: Path, files: dict[str, str], when: str) -> str:
    for path, content in files.items():
        (repo / path).parent.mkdir(parents=True, exist_ok=True)
        (repo / path).write_text(content)
    _git(repo, "add", "-A")
    _git(repo, "commit", "-q", "-m", f"change {when}", when=when)
    return _git(repo, "rev-parse", "HEAD")


def main() -> None:
    with tempfile.TemporaryDirectory() as tmp:
        origin = Path(tmp) / "origin"
        origin.mkdir()
        _git(origin, "init", "-q", "-b", "main")
        _git(origin, "config", "user.email", "dev@example.com")
        _git(origin, "config", "user.name", "Dev")
        poms = {f"{m}/pom.xml": "<project/>" for m in ("a", "b", "c")}
        pre_ai = _commit(
            origin,
            {
                **poms,
                **dict(
                    [
                        _java("a", "A", ("B",)),
                        _java("b", "B", ("C",)),
                        _java("c", "C", ("B",)),
                    ]
                ),
            },
            "2025-01-10T12:00:00Z",
        )
        head = _commit(
            origin,
            {
                "d/pom.xml": "<project/>",
                **dict(
                    [
                        _java("b", "B", ("A", "C")),
                        _java("c", "C"),
                        _java("d", "D", ("A",)),
                    ]
                ),
            },
            "2025-06-10T12:00:00Z",
        )
        config = RepoConfig(
            id=REPO,
            url=f"file://{origin}",
            role="robustness",
            snapshots=Snapshots(head=head, pre_ai=pre_ai),
            languages=("java",),
            groups=(ModuleGroup(name="all", paths=("**",)),),
        )
        result = compare(
            config, clones=Path(tmp) / "clones", parse_cache=None, workers=1
        )
        shutil.rmtree(OUT / REPO, ignore_errors=True)
        for run in (result.pre_ai, result.head):
            folder = write(run, OUT)
            path = folder / "analysis.json"
            data = orjson.loads(path.read_bytes())
            data["meta"]["url"] = URL
            path.write_bytes(orjson.dumps(data, option=JSON_OPTIONS))
        print(write_match(result, OUT))
        print(write_drift(result, OUT))


if __name__ == "__main__":
    main()

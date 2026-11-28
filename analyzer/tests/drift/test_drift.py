"""Drift between two snapshots of a scripted repo (D6): one cycle broken, one appeared."""

import os
import subprocess
from typing import TYPE_CHECKING

import msgspec
import orjson
import pytest

from driftguard.config import ModuleGroup, RepoConfig, Snapshots
from driftguard.drift.compute import Classification, Event, EventKind, verdict_for
from driftguard.pipeline import Comparison, compare, write_drift

if TYPE_CHECKING:
    from pathlib import Path


def _git(repo: Path, *args: str, when: str | None = None) -> str:
    env = {**os.environ, "GIT_CONFIG_NOSYSTEM": "1", "HOME": str(repo)}
    if when is not None:
        env |= {"GIT_AUTHOR_DATE": when, "GIT_COMMITTER_DATE": when}
    done = subprocess.run(["git", *args], cwd=repo, env=env, check=True, capture_output=True)
    return done.stdout.decode().strip()


def _java(module: str, name: str, uses: tuple[str, ...] = ()) -> tuple[str, str]:
    imports = "".join(f"import acme.{u.lower()}.{u};\n" for u in uses)
    fields = "".join(f"    private {u} {u.lower()};\n" for u in uses)
    body = f"package acme.{module};\n\n{imports}\npublic class {name} {{\n{fields}}}\n"
    return f"{module}/src/main/java/acme/{module}/{name}.java", body


def _commit(repo: Path, files: dict[str, str | None], when: str) -> str:
    for path, content in files.items():
        target = repo / path
        if content is None:
            target.unlink()
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content)
    _git(repo, "add", "-A")
    _git(repo, "commit", "-q", "-m", f"change {when}", when=when)
    return _git(repo, "rev-parse", "HEAD")


@pytest.fixture(scope="module")
def comparison(tmp_path_factory: pytest.TempPathFactory) -> Comparison:
    repo = tmp_path_factory.mktemp("origin")
    _git(repo, "init", "-q", "-b", "main")
    _git(repo, "config", "user.email", "dev@example.com")
    _git(repo, "config", "user.name", "Dev")
    poms = {f"{m}/pom.xml": "<project/>" for m in ("a", "b", "c", "d")}
    # pre_ai: a -> b, and b <-> c is a cycle
    pre_ai = _commit(
        repo,
        {
            **{k: v for k, v in poms.items() if not k.startswith("d/")},
            **dict([_java("a", "A", ("B",)), _java("b", "B", ("C",)), _java("c", "C", ("B",))]),
        },
        "2025-01-10T12:00:00Z",
    )
    # head: c no longer uses b (cycle broken), b now uses a (new cycle a <-> b),
    # and a new module d uses a (a neutral arrow that comes with a new module)
    head = _commit(
        repo,
        {
            "d/pom.xml": "<project/>",
            **dict([_java("b", "B", ("A", "C")), _java("c", "C"), _java("d", "D", ("A",))]),
        },
        "2025-06-10T12:00:00Z",
    )
    config = RepoConfig(
        id="acme",
        url=f"file://{repo}",
        role="robustness",
        snapshots=Snapshots(head=head, pre_ai=pre_ai),
        languages=("java",),
        groups=(ModuleGroup(name="all", paths=("**",)),),
    )
    work = tmp_path_factory.mktemp("work")
    return compare(config, clones=work / "clones", parse_cache=None, workers=1)


def test_cycles_broken_and_appeared_are_classified(comparison: Comparison) -> None:
    drift = comparison.drift
    kinds = {e.kind: e for e in drift.events if e.kind.startswith("cycle")}
    assert sorted(kinds) == ["cycle_appeared", "cycle_broken"]
    assert kinds["cycle_broken"].classification == "improvement"
    assert kinds["cycle_broken"].nodes == ("module:b", "module:c")
    assert kinds["cycle_appeared"].classification == "erosion"
    assert kinds["cycle_appeared"].nodes == ("module:a", "module:b")
    structure = next(v for v in drift.verdicts if v.dimension == "structure")
    assert structure.verdict == "mixed"
    assert {"cycle_appeared:module:a", "cycle_broken:module:b"} <= set(structure.events)


def test_arrows_inside_a_cycle_are_not_neutral(comparison: Comparison) -> None:
    arrows = {(a.src, a.dst): a for a in comparison.drift.arrows}
    assert arrows["module:b", "module:a"].kind == "added"
    assert arrows["module:b", "module:a"].classification == "erosion"  # closes a <-> b
    assert arrows["module:c", "module:b"].kind == "removed"
    assert arrows["module:c", "module:b"].classification == "improvement"  # broke b <-> c
    new_module = arrows["module:d", "module:a"]
    assert (new_module.classification, new_module.with_module_change) == ("neutral", True)
    assert comparison.drift.summary.arrows_added == 2
    assert comparison.drift.summary.arrows_removed == 1


def test_summary_counts_and_no_rule_comparison_without_a_documented_rule(
    comparison: Comparison,
) -> None:
    s = comparison.drift.summary
    assert (s.cycles.before, s.cycles.after) == (1, 1)
    assert (s.modules.before, s.modules.after) == (3, 4)
    assert s.rule_documented == (False, False)  # acme documents no rule
    assert not any(e.kind.startswith("rule") for e in comparison.drift.events)
    assert s.baseline_violations is None


def test_drift_file_is_sorted_and_byte_stable(comparison: Comparison, tmp_path: Path) -> None:
    first = write_drift(comparison, tmp_path / "one").read_bytes()
    second = write_drift(comparison, tmp_path / "two").read_bytes()
    assert first == second
    data = orjson.loads(first)
    assert [e["id"] for e in data["events"]] == sorted(e["id"] for e in data["events"])
    assert data["old_sha"] == comparison.match.old_sha
    assert msgspec.to_builtins(comparison.drift)["version"] == data["version"]


def _ev(kind: EventKind, cls: Classification, n: int) -> list[Event]:
    return [
        Event(
            id=f"{kind}:{i}",
            kind=kind,
            classification=cls,
            dimension="structure",
            nodes=(),
            before=0,
            after=0,
            findings=(),
        )
        for i in range(n)
    ]


@pytest.mark.parametrize(
    ("improvements", "erosions", "verdict", "leaning"),
    [
        (0, 0, "unchanged", None),
        (3, 0, "better", None),
        (0, 2, "worse", None),
        (15, 96, "mixed", "worse"),
        (10, 4, "mixed", "better"),
        (5, 7, "mixed", None),
    ],
)
def test_verdict_and_leaning(
    improvements: int, erosions: int, verdict: str, leaning: str | None
) -> None:
    events = [
        *_ev("cycle_broken", "improvement", improvements),
        *_ev("cycle_grew", "erosion", erosions),
    ]
    v = verdict_for("structure", events)
    assert (v.verdict, v.leaning, v.improvements, v.erosions) == (
        verdict,
        leaning,
        improvements,
        erosions,
    )

"""Real source trees through parsing, resolution, detection, ranking, and emission."""

import json
import os
import subprocess
from dataclasses import replace
from pathlib import Path
from typing import TYPE_CHECKING

import msgspec
import pytest

from driftguard.analyse.detectors.dependency_cycle import DependencyCycleDetector
from driftguard.analyse.detectors.oversized_component import OversizedComponentDetector
from driftguard.config import RepoConfig, Snapshots
from driftguard.emit.writer import analysis_hash
from driftguard.model.types import FileChurn
from driftguard.pipeline import analyze, analyze_directory, write

if TYPE_CHECKING:
    from driftguard.pipeline import AnalysisContext
    from driftguard.schema import Finding

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"


@pytest.mark.parametrize("name", ["dependency-cycle", "clean-chain"])
def test_cycle_fixture_reaches_ranked_analysis(name: str) -> None:
    fixture = FIXTURES / name
    expected = json.loads((fixture / "expected.json").read_text())
    run = analyze_directory(fixture, f"fixture-{name}", workers=1)
    cycles = [finding for finding in run.analysis.findings if finding.type == "dependency_cycle"]
    assert len(cycles) == len(expected["cycle_findings"])
    assert run.analysis.ranking == tuple(finding.id for finding in cycles)
    if not cycles:
        return
    finding = cycles[0]
    assert finding.nodes == ("module:catalog", "module:checkout", "module:pricing")
    assert {fact.name: fact.value for fact in finding.facts}["module_count"] == 3
    # the first hop points at one concrete class (PricingService): PLAN 4.3 alternative
    assert finding.tactics == ("restrict_dependencies", "abstract_common_services")
    evidence = {(item.file, item.start_line) for item in finding.evidence}
    for hop in expected["cycle_findings"][0]["hops"]:
        assert any((hop["file"], line) in evidence for line in hop["lines"])
    references = {ref.id: ref for ref in run.references.references}
    assert finding.reference_ids
    assert all(references[ref_id].status == "resolved" for ref_id in finding.reference_ids)
    assert analysis_hash(run.analysis) == analysis_hash(
        analyze_directory(fixture, f"fixture-{name}", workers=1).analysis
    )


@pytest.mark.parametrize("name", ["oversized-component", "normal-component"])
def test_oversized_fixture_uses_both_repo_relative_measures(name: str) -> None:
    fixture = FIXTURES / name
    expected = json.loads((fixture / "expected.json").read_text())
    run = analyze_directory(fixture, f"fixture-{name}", workers=1)
    findings = [f for f in run.analysis.findings if f.type == "oversized_component"]
    assert [f.nodes[0] for f in findings] == expected["oversized_findings"]
    assert run.analysis.ranking == tuple(f.id for f in findings)
    if not findings:
        return
    finding = findings[0]
    facts = {fact.name: fact for fact in finding.facts}
    assert facts["loc"].value >= expected["large_class"]["minimum_loc"]
    assert (
        facts["incoming_references"].value == expected["high_fan_in_class"]["incoming_references"]
    )
    assert facts["loc"].percentile == facts["incoming_references"].percentile == 0.95
    assert finding.tactics == ("split_module",)
    evidence = finding.evidence[0]
    assert (evidence.file, evidence.start_line) in {
        (hop["file"], line) for hop in expected["outside_references"] for line in hop["lines"]
    }
    assert (fixture / evidence.file).read_text().splitlines()[evidence.start_line - 1].strip()


def test_two_module_cycle_from_parsed_typescript(tmp_path: Path) -> None:
    sources = {
        "a/package.json": '{"name":"a"}',
        "b/package.json": '{"name":"b"}',
        "a/main.ts": 'import { b } from "../b/main";\nexport const a = b;\n',
        "b/main.ts": 'import { a } from "../a/main";\nexport const b = a;\n',
    }
    for name, content in sources.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
    run = analyze_directory(tmp_path, "two-module-cycle", workers=1)
    assert [f.nodes for f in run.analysis.findings] == [("module:a", "module:b")]
    assert len(run.analysis.findings[0].evidence) == 2


def test_scc_with_shorter_example_loop_keeps_all_component_nodes(tmp_path: Path) -> None:
    sources = {
        "a/package.json": '{"name":"a"}',
        "b/package.json": '{"name":"b"}',
        "c/package.json": '{"name":"c"}',
        "a/main.ts": 'import { b } from "../b/main";\nexport const a = b;\n',
        "b/main.ts": (
            'import { a } from "../a/main";\n'
            'import { c } from "../c/main";\n'
            "export const b = a + c;\n"
        ),
        "c/main.ts": 'import { a } from "../a/main";\nexport const c = a;\n',
    }
    for name, content in sources.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
    run = analyze_directory(tmp_path, "three-module-scc", workers=1)
    assert len(run.analysis.findings) == 1
    finding = run.analysis.findings[0]
    assert finding.nodes == ("module:a", "module:b", "module:c")
    assert len(finding.evidence) == 2  # a -> b -> a is the shortest return path
    assert {fact.name: fact.value for fact in finding.facts}["module_count"] == 3


def test_missing_source_witness_prevents_detection() -> None:
    def check(context: AnalysisContext) -> tuple[tuple[Finding, ...], tuple[str, ...]]:
        cycle_edges = tuple(
            msgspec.structs.replace(edge, evidence=())
            if edge.level == "module" and edge.src == "module:checkout"
            else edge
            for edge in context.graph.edges
        )
        cycle_graph = msgspec.structs.replace(context.graph, edges=cycle_edges)
        assert DependencyCycleDetector().detect(replace(context, graph=cycle_graph)) == ()
        return (), ()

    analyze_directory(
        FIXTURES / "dependency-cycle", "missing-cycle-witness", workers=1, analyse=check
    )

    def check_oversized(context: AnalysisContext) -> tuple[tuple[Finding, ...], tuple[str, ...]]:
        class_edges = tuple(
            msgspec.structs.replace(edge, evidence=()) if edge.level == "class" else edge
            for edge in context.graph.edges
        )
        graph = msgspec.structs.replace(context.graph, edges=class_edges)
        assert OversizedComponentDetector().detect(replace(context, graph=graph)) == ()
        return (), ()

    analyze_directory(
        FIXTURES / "oversized-component",
        "missing-oversized-witness",
        workers=1,
        analyse=check_oversized,
    )


def test_detector_output_is_independent_of_reference_order() -> None:
    def check(context: AnalysisContext) -> tuple[tuple[Finding, ...], tuple[str, ...]]:
        detector = DependencyCycleDetector()
        assert detector.detect(context) == detector.detect(
            replace(context, refs=tuple(reversed(context.refs)))
        )
        return (), ()

    analyze_directory(
        FIXTURES / "dependency-cycle", "reordered-cycle-refs", workers=1, analyse=check
    )


def test_equal_size_percentiles_do_not_create_oversized_finding(tmp_path: Path) -> None:
    sources = {
        "core/package.json": '{"name":"core"}',
        "client/package.json": '{"name":"client"}',
        "core/A.ts": "export class A {}\n",
        "client/X.ts": 'import { A } from "../core/A"; export class X extends A {}\n',
    }
    for name, content in sources.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
    run = analyze_directory(tmp_path, "equal-size-boundary", workers=1)
    assert len({n.metrics.lines for n in run.analysis.nodes if n.level == "class"}) == 1
    assert any(edge.level == "class" for edge in run.analysis.edges)
    assert run.analysis.findings == ()


def test_cycle_exposure_counts_outside_modules_once(tmp_path: Path) -> None:
    sources = {
        "a/package.json": '{"name":"a"}',
        "b/package.json": '{"name":"b"}',
        "c/package.json": '{"name":"c"}',
        "d/package.json": '{"name":"d"}',
        "a/main.ts": 'import { b } from "../b/main";\nexport const a = b;\n',
        "b/main.ts": 'import { a } from "../a/main";\nexport const b = a;\n',
        "c/main.ts": (
            'import { a } from "../a/main";\n'
            'import { a as another } from "../a/main";\n'
            "export const c = a + another;\n"
        ),
        "d/main.ts": 'import { b } from "../b/main";\nexport const d = b;\n',
    }
    for name, content in sources.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
    run = analyze_directory(tmp_path, "outside-modules", workers=1)
    assert len(run.analysis.findings) == 1
    facts = {fact.name: fact.value for fact in run.analysis.findings[0].facts}
    assert facts["outside_modules"] == 2


def test_mixed_type_edge_marks_chosen_type_only_witness(tmp_path: Path) -> None:
    sources = {
        "a/package.json": '{"name":"a"}',
        "b/package.json": '{"name":"b"}',
        "a/main.ts": (
            'import type { B } from "../b/main";\n'
            'import { value } from "../b/main";\n'
            "export type A = B;\nexport const a = value;\n"
        ),
        "b/main.ts": (
            'import type { A } from "../a/main";\nexport type B = A;\nexport const value = 1;\n'
        ),
    }
    for name, content in sources.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
    run = analyze_directory(tmp_path, "mixed-type-cycle", workers=1)
    edge = next(e for e in run.analysis.edges if e.src == "module:a" and e.dst == "module:b")
    assert not edge.type_only
    assert len(run.analysis.findings) == 1
    facts = {fact.name: fact.value for fact in run.analysis.findings[0].facts}
    assert facts["type_only_hops"] == 2


def test_cycle_starts_at_most_changed_witness_file() -> None:
    def check(context: AnalysisContext) -> tuple[tuple[Finding, ...], tuple[str, ...]]:
        path = "pricing/src/main/java/dev/driftguard/fixture/pricing/PricingService.java"
        history = msgspec.structs.replace(
            context.history,
            churn=(FileChurn(path=path, commits=5, lines_added=10, lines_deleted=1, authors=1),),
        )
        (finding,) = DependencyCycleDetector().detect(replace(context, history=history))
        assert "module:pricing to module:catalog" in finding.first_inspection
        assert f"at {path}:" in finding.first_inspection
        return (), ()

    analyze_directory(FIXTURES / "dependency-cycle", "churn-witness", workers=1, analyse=check)


def test_oversized_activity_uses_changed_lines() -> None:
    def check(context: AnalysisContext) -> tuple[tuple[Finding, ...], tuple[str, ...]]:
        path = "core/src/main/java/dev/driftguard/fixture/core/LargeLedger.java"
        history = msgspec.structs.replace(
            context.history,
            churn=(FileChurn(path=path, commits=1, lines_added=40, lines_deleted=5, authors=1),),
        )
        (finding,) = OversizedComponentDetector().detect(replace(context, history=history))
        fact = next(fact for fact in finding.facts if fact.name == "file_churn")
        assert (fact.value, fact.unit) == (45, "lines changed")
        assert finding.activity_percentile == fact.percentile == 0.95
        return (), ()

    analyze_directory(
        FIXTURES / "oversized-component", "oversized-with-churn", workers=1, analyse=check
    )


def test_local_git_repo_runs_through_history_detectors_ranking_and_output(
    tmp_path: Path,
) -> None:
    origin = tmp_path / "origin"
    origin.mkdir()
    env = {
        **os.environ,
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_AUTHOR_DATE": "2026-07-01T12:00:00Z",
        "GIT_COMMITTER_DATE": "2026-07-01T12:00:00Z",
    }

    def git(*args: str) -> str:
        done = subprocess.run(["git", *args], cwd=origin, env=env, check=True, capture_output=True)
        return done.stdout.decode().strip()

    git("init", "-q", "-b", "main")
    git("config", "user.email", "dev@example.com")
    git("config", "user.name", "Dev")
    for name, content in {
        "a/package.json": '{"name":"a"}',
        "b/package.json": '{"name":"b"}',
        "a/main.ts": 'import { b } from "../b/main";\nexport const a = b;\n',
        "b/main.ts": 'import { a } from "../a/main";\nexport const b = a;\n',
    }.items():
        path = origin / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
    git("add", "-A")
    git("commit", "-q", "-m", "add two connected modules")
    head = git("rev-parse", "HEAD")
    repo = RepoConfig(
        id="local-cycle",
        url=origin.resolve().as_uri(),
        role="robustness",
        snapshots=Snapshots(head=head),
        languages=("typescript",),
    )
    run = analyze(repo, clones=tmp_path / "clones", parse_cache=None, workers=1)
    assert run.analysis.meta.sha == head
    assert run.analysis.meta.history.commits == 1
    assert len(run.analysis.findings) == 1
    finding = run.analysis.findings[0]
    assert finding.type == "dependency_cycle"
    assert finding.commits == (head,)
    assert run.analysis.ranking == (finding.id,)
    assert {fact.name: fact.value for fact in finding.facts}["witness_file_commits"] == 1
    out = write(run, tmp_path / "results")
    assert (out / "analysis.json").is_file()
    assert (out / "references.json").is_file()

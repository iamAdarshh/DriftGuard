"""History-backed hotspot and documented-rule findings from parsed programs."""

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

from driftguard.config import RepoConfig, Snapshots
from driftguard.emit.writer import analysis_hash
from driftguard.pipeline import Run, analyze, analyze_directory

FIXTURES = Path(__file__).resolve().parents[3] / "fixtures"


def _history_run(
    tmp_path: Path, changed_file: str, extra_commits: int, *, equal_branches: bool = False
) -> Run:
    origin = tmp_path / "origin"
    shutil.copytree(FIXTURES / "maintenance-hotspot", origin)
    if equal_branches:
        hot = (origin / "src/hot.service.ts").read_text()
        for number in range(1, 10):
            (origin / f"src/cold{number}.ts").write_text(hot.replace("HotService", f"Cold{number}"))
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
    git("add", "-A")
    git("commit", "-q", "-m", "initial source")
    for number in range(extra_commits):
        with (origin / changed_file).open("a") as output:
            output.write(f"// Follow-up file edit {number + 1}\n")
        git("add", changed_file)
        git("commit", "-q", "-m", f"edit {changed_file} again")
    head = git("rev-parse", "HEAD")
    repo = RepoConfig(
        id="maintenance-hotspot-demo",
        url=origin.resolve().as_uri(),
        role="robustness",
        snapshots=Snapshots(head=head),
        languages=("typescript",),
    )
    return analyze(repo, clones=tmp_path / "clones", parse_cache=None, workers=1)


@pytest.mark.parametrize(
    ("changed_file", "extra_commits", "equal_branches", "expected_count"),
    [
        ("src/hot.service.ts", 2, False, 1),
        ("src/hot.service.ts", 1, False, 0),
        ("src/cold1.ts", 2, False, 0),
        ("src/hot.service.ts", 2, True, 0),
    ],
)
def test_hotspot_needs_activity_and_branchiness_in_same_file(
    tmp_path: Path, changed_file: str, extra_commits: int, equal_branches: bool, expected_count: int
) -> None:
    expected = json.loads((FIXTURES / "maintenance-hotspot" / "expected.json").read_text())
    run = _history_run(tmp_path, changed_file, extra_commits, equal_branches=equal_branches)
    hotspots = [finding for finding in run.analysis.findings if finding.type == "hotspot"]
    assert len(hotspots) == expected_count
    if extra_commits == 2 and changed_file == expected["hot_file"] and not equal_branches:
        assert expected_count == expected["expected_findings_with_three_commits"]
    assert run.analysis.ranking == tuple(finding.id for finding in hotspots)
    if not hotspots:
        return
    finding = hotspots[0]
    facts = {fact.name: fact for fact in finding.facts}
    assert finding.nodes == ("class:src/hot.service.ts",)
    assert facts["qualifying_commits"].value == expected["qualifying_commits"]
    assert facts["method_branches"].value >= expected["minimum_branches"]
    assert finding.activity_percentile == finding.exposure_percentile == 0.95
    assert finding.tactics == ()
    assert len(finding.commits) == 3
    assert finding.evidence[0].file == expected["hot_file"]
    assert finding.evidence[0].start_line == 2
    assert "file commits" in finding.first_inspection
    assert analysis_hash(run.analysis) == analysis_hash(
        analyze(
            RepoConfig(
                id="maintenance-hotspot-demo",
                url=(tmp_path / "origin").resolve().as_uri(),
                role="robustness",
                snapshots=Snapshots(head=run.analysis.meta.sha),
                languages=("typescript",),
            ),
            clones=tmp_path / "clones",
            parse_cache=None,
            workers=1,
        ).analysis
    )


def test_hotspot_fixture_without_git_history_is_clean() -> None:
    fixture = FIXTURES / "maintenance-hotspot"
    expected = json.loads((fixture / "expected.json").read_text())
    run = analyze_directory(fixture, "fixture-maintenance-hotspot", workers=1)
    assert (
        len([finding for finding in run.analysis.findings if finding.type == "hotspot"])
        == (expected["expected_findings_without_history"])
    )


@pytest.mark.parametrize(
    ("repo_id", "fixture", "document", "use_file", "use_line"),
    [
        (
            "artemis",
            "artemis-entity-manager",
            "docs/server-guidelines.md",
            "src/main/java/dev/driftguard/fixture/artemis/DirectEntityManagerService.java",
            8,
        ),
        (
            "n8n",
            "n8n-typeorm-boundary",
            "AGENTS.md",
            "packages/api/src/direct-typeorm.service.ts",
            1,
        ),
    ],
)
def test_documented_rule_fixtures_publish_only_verified_use(
    repo_id: str, fixture: str, document: str, use_file: str, use_line: int
) -> None:
    source = FIXTURES / fixture
    expected = json.loads((source / "expected.json").read_text())
    run = analyze_directory(source, repo_id, workers=1)
    rules = [finding for finding in run.analysis.findings if finding.type == "project_rule"]
    assert len(rules) == sum(item["expected_violations"] for item in expected["services"])
    (finding,) = rules
    assert finding.rule_id == expected["rule_id"]
    assert finding.label == "project_rule_violated"
    assert finding.tactics == ("use_an_intermediary",)
    assert {(e.file, e.start_line) for e in finding.evidence} == {
        (document, expected["document"]["line"]),
        (use_file, use_line),
    }
    assert run.analysis.ranking == (finding.id,)
    assert len(finding.reference_ids) == 1
    witness = next(ref for ref in run.references.references if ref.id == finding.reference_ids[0])
    assert witness.status == "resolved"
    assert analysis_hash(run.analysis) == analysis_hash(
        analyze_directory(source, repo_id, workers=1).analysis
    )
    fixture_run = analyze_directory(source, f"fixture-{fixture}", workers=1)
    assert [
        item.rule_id for item in fixture_run.analysis.findings if item.type == "project_rule"
    ] == [expected["rule_id"]]


def test_rule_without_pinned_document_is_not_reported(tmp_path: Path) -> None:
    source = tmp_path / "artemis"
    shutil.copytree(FIXTURES / "artemis-entity-manager", source)
    (source / "docs/server-guidelines.md").unlink()
    run = analyze_directory(source, "artemis", workers=1)
    assert not [finding for finding in run.analysis.findings if finding.type == "project_rule"]


def test_similarly_named_local_entity_manager_is_not_a_violation(tmp_path: Path) -> None:
    source = tmp_path / "artemis"
    shutil.copytree(FIXTURES / "artemis-entity-manager", source)
    package = source / "src/main/java/dev/driftguard/fixture/artemis/local"
    package.mkdir()
    (package / "EntityManager.java").write_text(
        "package dev.driftguard.fixture.artemis.local;\npublic interface EntityManager {}\n"
    )
    service = source / "src/main/java/dev/driftguard/fixture/artemis/LocalManagerService.java"
    service.write_text(
        "package dev.driftguard.fixture.artemis;\n"
        "import dev.driftguard.fixture.artemis.local.EntityManager;\n"
        "import org.springframework.stereotype.Service;\n"
        "@Service public class LocalManagerService {\n"
        "  public LocalManagerService(EntityManager manager) {}\n}\n"
    )
    run = analyze_directory(source, "artemis", workers=1)
    rules = [finding for finding in run.analysis.findings if finding.type == "project_rule"]
    assert len(rules) == 1
    assert rules[0].evidence[-1].file.endswith("DirectEntityManagerService.java")


def test_n8n_subpath_import_is_caught_but_db_adapter_is_exempt(tmp_path: Path) -> None:
    source = tmp_path / "n8n"
    shutil.copytree(FIXTURES / "n8n-typeorm-boundary", source)
    handler = source / "packages/api/src/order.handler.ts"
    handler.write_text(
        "import { Entity } from '@n8n/typeorm/driver';\nexport class OrderHandler {}\n"
    )
    (source / "packages/typeorm/src/driver.ts").write_text("export class Entity {}\n")
    (source / "packages/typeorm/package.json").write_text(
        '{"name":"@n8n/typeorm","exports":{".":"./src/index.ts","./driver":"./src/driver.ts"}}\n'
    )
    adapter = source / "packages/db/src/legacy.service.ts"
    adapter.write_text("import { Entity } from '@n8n/typeorm';\nexport class LegacyService {}\n")
    entity = source / "packages/api/src/persistence.service.ts"
    entity.write_text(
        "import { Entity } from '@n8n/typeorm';\n@Entity()\nexport class PersistenceService {}\n"
    )
    unresolved = source / "packages/api/src/unresolved.service.ts"
    unresolved.write_text(
        "import { Entity } from '@n8n/typeorm/missing';\nexport class UnresolvedService {}\n"
    )
    run = analyze_directory(source, "n8n", workers=1)
    rules = [finding for finding in run.analysis.findings if finding.type == "project_rule"]
    assert {finding.evidence[-1].file for finding in rules} == {
        "packages/api/src/direct-typeorm.service.ts",
        "packages/api/src/order.handler.ts",
    }

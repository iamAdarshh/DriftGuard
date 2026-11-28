"""Rule re-exports, one card per use line, cycle peers, Top-5 type cap, skipped findings."""

import shutil
from typing import TYPE_CHECKING, Literal

from driftguard.analyse.evidence import publish
from driftguard.analyse.ranking import percentile_of, rank_findings
from driftguard.analyse.registry import with_cohesion_tactic
from driftguard.pipeline import FIXTURES, analyze_directory
from driftguard.schema import Evidence, Fact, Finding

if TYPE_CHECKING:
    from pathlib import Path


def _n8n_fixture(tmp_path: Path) -> Path:
    """The n8n boundary fixture, with `@n8n/db` re-exporting TypeORM names."""
    root = tmp_path / "n8n"
    shutil.copytree(FIXTURES / "n8n-typeorm-boundary", root)
    (root / "packages/typeorm/src/index.ts").write_text(
        "export class Entity {}\nexport function In() {}\nexport function Not() {}\n"
    )
    (root / "packages/db/src/index.ts").write_text(
        "export class OrderRepository {}\nexport { In, Not } from '@n8n/typeorm';\n"
    )
    (root / "packages/api/src/reexport.service.ts").write_text(
        "import { In, Not, OrderRepository } from '@n8n/db';\n\n"
        "export class ReexportService {\n    repo = new OrderRepository();\n"
        "    where = [In, Not];\n}\n"
    )
    # TypeORM's own code uses TypeORM: not a boundary breach
    (root / "packages/typeorm/src/entity.factory.ts").write_text(
        "import { Entity } from './index';\n\nexport class EntityFactory {\n"
        "    make = () => new Entity();\n}\n"
    )
    # the maintainers' baseline knows about the direct import only
    (root / ".code-health-baseline.json").write_text(
        '{"version": 1, "violations": {"packages/api/src/direct-typeorm.service.ts": '
        '[{"rule": "typeorm-persistence-boundary", "line": 1, "message": "m", "hash": "h"}],'
        ' "packages/api/package.json": [{"rule": "catalog-violations", "line": 2}]}}'
    )
    (root / "packages/api/src/two-names.service.ts").write_text(
        "import { Entity, In } from '@n8n/typeorm';\n\n"
        "export class TwoNamesService {\n    used = [Entity, In];\n}\n"
    )
    return root


def test_n8n_rule_follows_reexports_and_merges_names_on_one_line(tmp_path: Path) -> None:
    run = analyze_directory(_n8n_fixture(tmp_path), "fixture-n8n-typeorm-boundary", workers=1)
    rules = {f.evidence[-1].file: f for f in run.analysis.findings if f.type == "project_rule"}
    assert sorted(rules) == [
        "packages/api/src/direct-typeorm.service.ts",
        "packages/api/src/reexport.service.ts",  # `In`, `Not` re-exported by @n8n/db
        "packages/api/src/two-names.service.ts",
    ]
    reexport = rules["packages/api/src/reexport.service.ts"]
    assert len(reexport.reference_ids) == 2  # In and Not; OrderRepository is allowed
    assert "OrderRepository" not in reexport.title
    two = rules["packages/api/src/two-names.service.ts"]
    assert len(two.reference_ids) == 2  # one card for the one import line
    assert {f.name: f.value for f in two.facts}["forbidden_uses"] == 2
    assert "repository-backed.service.ts" not in " ".join(rules)
    # PLAN 4.1: matches with the maintainers' baseline are labelled as known
    direct = rules["packages/api/src/direct-typeorm.service.ts"]
    assert direct.title.endswith("(known, baselined by maintainers)")
    assert {f.name: f.value for f in direct.facts}["in_maintainer_baseline"] == 1
    assert {f.name: f.value for f in two.facts}["in_maintainer_baseline"] == 0
    assert "baselined" not in two.title


def test_percentile_of_uses_the_midrank_convention() -> None:
    assert percentile_of(5.0, [1.0, 2.0, 5.0, 9.0]) == 0.625
    assert percentile_of(10.0, [1.0, 2.0]) == 1.0
    assert percentile_of(0.0, [1.0, 2.0]) == 0.0
    assert percentile_of(3.0, []) == 0.5


def _card(
    name: str, group: str, kind: Literal["hotspot", "oversized_component"], score: float
) -> Finding:
    return Finding(
        id=name,
        type=kind,
        label="maintenance_hypothesis" if kind == "hotspot" else "structural_observation",
        dimension="change_risk" if kind == "hotspot" else "structure",
        level="class",
        title=name,
        group=group,
        nodes=(f"class:{name}",),
        evidence=(Evidence(file=f"{name}.ts", start_line=1, end_line=1),),
        facts=(Fact(name="measure", value=1, unit="uses"),),
        activity_percentile=score,
        exposure_percentile=score,
        first_inspection=f"Inspect {name}.ts:1.",
    )


def test_top_five_caps_one_type_at_two_then_tops_up() -> None:
    hotspots = [_card(f"hot{i}", f"g{i}", "hotspot", 0.99 - i / 100) for i in range(5)]
    oversized = [_card("big", "g9", "oversized_component", 0.5)]
    _, ranking = rank_findings((*hotspots, *oversized))
    # two hotspots, the oversized card, then the cap is relaxed to fill five
    assert ranking == ("hot0", "hot1", "hot2", "hot3", "big")
    _, only_two_types = rank_findings((*hotspots[:2], *oversized))
    assert only_two_types == ("hot0", "hot1", "big")


def test_a_finding_that_fails_its_check_is_left_out() -> None:
    card = _card("hot", "g", "hotspot", 0.9)

    def failing(finding: Finding) -> Finding:
        raise ValueError(f"no witness for {finding.id}")

    def passing(finding: Finding) -> Finding:
        return finding

    assert publish(failing, card) is None
    assert publish(passing, card) is card


def test_hotspot_suggests_cohesion_only_in_an_oversized_class() -> None:
    hot = _card("same", "g", "hotspot", 0.9)
    lone = _card("lone", "g", "hotspot", 0.9)
    big = _card("same", "g", "oversized_component", 0.9).model_copy(update={"id": "big"})
    tactics = {f.id: f.tactics for f in with_cohesion_tactic((hot, lone, big))}
    assert tactics == {"same": ("increase_cohesion",), "lone": (), "big": ()}


def test_merged_card_keeps_one_copy_of_a_shared_fact() -> None:
    churn = Fact(name="file_churn", value=1504, unit="lines changed")
    hot = _card("same", "g", "hotspot", 0.9).model_copy(update={"facts": (churn,)})
    big = _card("same", "g", "oversized_component", 0.95).model_copy(
        update={"id": "big", "facts": (churn.model_copy(update={"percentile": 0.99}),)}
    )
    findings, _ = rank_findings((hot, big))
    card = next(f for f in findings if f.id == "big")
    assert [(f.name, f.percentile) for f in card.facts] == [("file_churn", 0.99)]

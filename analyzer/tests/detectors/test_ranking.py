"""A small report with competing rule, hotspot, and structural cards."""

from typing import Literal

import pytest

from driftguard.analyse.ranking import percentile_ranks, rank_findings
from driftguard.schema import Evidence, Fact, Finding


def _finding(
    name: str,
    group: str,
    entity: str,
    *,
    kind: Literal["hotspot", "project_rule", "oversized_component"] = "hotspot",
    activity: float | None = None,
    exposure: float | None = None,
    measure: int = 1,
    evidence_line: int = 1,
) -> Finding:
    return Finding(
        id=name,
        type=kind,
        label=(
            "project_rule_violated"
            if kind == "project_rule"
            else "structural_observation"
            if kind == "oversized_component"
            else "maintenance_hypothesis"
        ),
        dimension="change_risk" if kind == "hotspot" else "structure",
        level="class",
        title=name,
        rule_id="documented-boundary" if kind == "project_rule" else None,
        group=group,
        nodes=(f"class:{entity}",),
        evidence=(Evidence(file=f"{entity}.ts", start_line=evidence_line, end_line=evidence_line),),
        facts=(Fact(name="measure", value=measure, unit="uses"),),
        activity_percentile=activity,
        exposure_percentile=exposure,
        first_inspection=f"Inspect {entity}.ts:1.",
    )


def _report_candidates() -> tuple[Finding, ...]:
    return (
        _finding("rule:gamma", "core", "service-c", kind="project_rule"),
        _finding("rule:beta", "operations", "service-b", kind="project_rule"),
        _finding("rule:alpha", "core", "service-a", kind="project_rule"),
        _finding("hotspot:core-extra", "core", "service-d", activity=0.99, exposure=0.99),
        _finding("hotspot:ui", "ui", "screen", activity=0.95, exposure=0.85, measure=4),
        _finding("hotspot:analytics", "analytics", "report", activity=0.8, exposure=0.9),
        _finding("hotspot:operations", "operations", "worker", activity=0.5, exposure=0.5),
        _finding("hotspot:ui-low", "ui", "dialog", activity=0.2, exposure=0.3),
        _finding(
            "oversized:ui",
            "ui",
            "screen",
            kind="oversized_component",
            activity=0.7,
            exposure=0.7,
            measure=9,
            evidence_line=2,
        ),
    )


def test_midrank_percentiles_include_all_peers_and_share_ties() -> None:
    assert percentile_ranks({"low": 1, "tie-b": 5, "tie-a": 5, "high": 9}) == {
        "high": 0.875,
        "low": 0.125,
        "tie-a": 0.5,
        "tie-b": 0.5,
    }
    assert percentile_ranks({"only": 7}) == {"only": 0.5}
    assert percentile_ranks({"b": 7, "a": 7}) == {"a": 0.5, "b": 0.5}
    assert percentile_ranks({}) == {}
    with pytest.raises(ValueError, match="finite"):
        percentile_ranks({"bad": float("nan")})


def test_top_five_rule_priority_merge_and_two_cards_per_group() -> None:
    scored, top = rank_findings(_report_candidates())
    assert top == (
        "rule:alpha",
        "rule:beta",
        "rule:gamma",
        "hotspot:ui",
        "hotspot:analytics",
    )
    assert len(scored) == 9  # the secondary finding remains available
    assert tuple(finding.id for finding in scored[:5]) == top
    assert tuple(finding.id for finding in scored[5:]) == tuple(
        sorted(finding.id for finding in scored[5:])
    )
    assert "oversized:ui" not in top
    assert "hotspot:core-extra" not in top  # core already has two rule cards
    ui = next(f for f in scored if f.id == "hotspot:ui")
    assert ui.score == 0.9  # highest individual score; no score aggregation
    assert [fact.value for fact in ui.facts] == [4, 9]  # both findings' raw facts
    assert ui.evidence == (
        Evidence(file="screen.ts", start_line=1, end_line=1),
        Evidence(file="screen.ts", start_line=2, end_line=2),
    )
    assert ui.first_inspection == "Inspect screen.ts:1."
    assert all(f.score is None for f in scored if f.type == "project_rule")


def test_ranking_is_independent_of_candidate_input_order() -> None:
    candidates = _report_candidates()
    first = rank_findings(candidates)
    second = rank_findings(tuple(reversed(candidates)))
    assert second == first


def test_equal_scores_use_stable_ids_and_fewer_than_five_are_returned() -> None:
    a = _finding("hotspot:a", "a", "a", activity=0.5, exposure=0.5)
    b = _finding("hotspot:b", "b", "b", activity=0.8, exposure=0.2)
    _, top = rank_findings((b, a))
    assert top == ("hotspot:a", "hotspot:b")
    assert rank_findings(()) == ((), ())


def test_rule_and_hotspot_on_one_entity_make_one_rule_card_with_highest_numeric_score() -> None:
    rule = _finding("rule:boundary", "core", "service", kind="project_rule", measure=2)
    hotspot = _finding("hotspot:service", "core", "service", activity=0.8, exposure=0.6, measure=8)
    scored, top = rank_findings((hotspot, rule))
    assert top == ("rule:boundary",)
    assert len(scored) == 2
    card = next(finding for finding in scored if finding.id == top[0])
    assert card.score == 0.7
    assert [fact.value for fact in card.facts] == [2, 8]
    assert card.first_inspection == rule.first_inspection


def test_merged_card_keeps_reference_ids_and_commits_in_sorted_order() -> None:
    high = _finding("hotspot:high", "ui", "screen", activity=0.8, exposure=0.8)
    low = _finding(
        "oversized:low", "ui", "screen", kind="oversized_component", activity=0.2, exposure=0.2
    )
    high = high.model_copy(update={"reference_ids": ("r-b",), "commits": ("b" * 40,)})
    low = low.model_copy(update={"reference_ids": ("r-a",), "commits": ("a" * 40,)})
    scored, top = rank_findings((low, high))
    assert top == ("hotspot:high",)
    card = next(finding for finding in scored if finding.id == top[0])
    assert card.reference_ids == ("r-a", "r-b")
    assert card.commits == ("a" * 40, "b" * 40)


def test_missing_percentile_and_conflicting_entity_groups_are_rejected() -> None:
    missing = _finding("hotspot:missing", "core", "x", activity=0.5)
    with pytest.raises(ValueError, match="needs both ranking percentiles"):
        rank_findings((missing,))
    a = _finding("hotspot:a", "core", "same", activity=0.5, exposure=0.5)
    b = _finding("hotspot:b", "ui", "same", activity=0.6, exposure=0.6)
    with pytest.raises(ValueError, match="disagree on module group"):
        rank_findings((a, b))

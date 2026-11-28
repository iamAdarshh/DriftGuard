"""Deterministic percentile scores and Top-5 finding selection (PLAN 5, D8)."""

from collections import defaultdict
from math import isfinite
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence

    from driftguard.schema import Evidence, Fact, Finding


def percentile_ranks(values: Mapping[str, float]) -> dict[str, float]:
    """Return midrank percentiles within one caller-chosen peer population.

    Each value gets (number below + half the number equal) / population size.
    Thus a singleton or an all-equal population gets 0.5; ties share a rank.
    The caller chooses the correct peers (for example, one language for method
    branches), including entities that did not become findings.
    """
    if any(not isfinite(value) for value in values.values()):
        raise ValueError("percentile inputs must be finite")
    ordered = sorted(values.items(), key=lambda item: (item[1], item[0]))
    result: dict[str, float] = {}
    start = 0
    while start < len(ordered):
        end = start + 1
        while end < len(ordered) and ordered[end][1] == ordered[start][1]:
            end += 1
        rank = round((start + (end - start) / 2) / len(ordered), 6)
        for identifier, _ in ordered[start:end]:
            result[identifier] = rank
        start = end
    return dict(sorted(result.items()))


def percentile_of(value: float, population: Sequence[float]) -> float:
    """Midrank percentile of `value` against a peer population it is not part of.

    Same convention as `percentile_ranks`: (number below + half the number
    equal) / population size. For an entity (a cycle) whose peers are of
    another kind (files, modules), so it is measured on the same scale.
    """
    if not population:
        return 0.5
    if not isfinite(value) or any(not isfinite(v) for v in population):
        raise ValueError("percentile inputs must be finite")
    below = sum(v < value for v in population)
    equal = sum(v == value for v in population)
    return round((below + equal / 2) / len(population), 6)


def rank_findings(findings: Sequence[Finding]) -> tuple[tuple[Finding, ...], tuple[str, ...]]:
    """Score all findings and return them with up to five primary card IDs.

    Findings on identical node sets form one card. Its primary is the best
    individual finding; its facts and evidence include every member. All
    individual findings remain in the output so their types are preserved.
    Only already verified project-rule findings should be supplied here.
    """
    if len({finding.id for finding in findings}) != len(findings):
        raise ValueError("ranking needs unique finding IDs")
    scored = tuple(_score(finding) for finding in findings)
    entities: dict[tuple[str, ...], list[Finding]] = defaultdict(list)
    for finding in scored:
        entities[finding.nodes].append(finding)

    primary_by_id: dict[str, Finding] = {}
    for members in entities.values():
        groups = {member.group for member in members}
        if len(groups) != 1:
            raise ValueError("findings on one entity disagree on module group")
        primary = min(members, key=_order)
        primary_by_id[primary.id] = _merge(primary, members)

    ordered_cards = sorted(primary_by_id.values(), key=_order)
    ranking = _top_five(ordered_cards)

    rank_index = {identifier: index for index, identifier in enumerate(ranking)}
    all_findings = tuple(
        sorted(
            (primary_by_id.get(f.id, f) for f in scored),
            key=lambda finding: (rank_index.get(finding.id, len(ranking)), finding.id),
        )
    )
    return all_findings, tuple(ranking)


TOP = 5
PER_GROUP = 2  # D2 variety rule: at most 2 of the Top 5 from one module group
PER_TYPE = 2  # and at most 2 of one finding type, so one detector can't fill it


def _top_five(cards: Sequence[Finding]) -> list[str]:
    """Pick up to five cards in rank order under the variety caps.

    Rule breaches are exempt from the type cap (D8: they come first). If the caps
    leave fewer than five, the remaining slots go to the next cards in order
    that still respect the group cap, so a repo with only two finding types
    still shows five.
    """
    chosen: list[Finding] = []
    for type_capped in (True, False):
        for card in cards:
            if len(chosen) == TOP:
                break
            if card.id in {c.id for c in chosen} or (
                sum(c.group == card.group for c in chosen) >= PER_GROUP
            ):
                continue
            if (
                type_capped
                and card.type != "project_rule"
                and sum(c.type == card.type for c in chosen) >= PER_TYPE
            ):
                continue
            chosen.append(card)
    return [card.id for card in sorted(chosen, key=_order)]


def _score(finding: Finding) -> Finding:
    if finding.type == "project_rule":
        if finding.label != "project_rule_violated" or not finding.rule_id:
            raise ValueError("only verified project-rule findings get rule priority")
        return finding.model_copy(
            update={"activity_percentile": None, "exposure_percentile": None, "score": None}
        )
    if finding.activity_percentile is None or finding.exposure_percentile is None:
        raise ValueError(f"finding {finding.id} needs both ranking percentiles")
    return finding.model_copy(
        update={"score": round((finding.activity_percentile + finding.exposure_percentile) / 2, 6)}
    )


def _order(finding: Finding) -> tuple[int, float, str]:
    if finding.type == "project_rule":
        return (0, 0.0, finding.id)
    assert finding.score is not None
    return (1, -finding.score, finding.id)


def _merge(primary: Finding, members: Sequence[Finding]) -> Finding:
    # The same measurement from two detectors (file churn from the hotspot and
    # from the oversized card) is one fact; keep the copy with a percentile.
    facts: dict[tuple[str, str, float], Fact] = {}
    evidence: dict[tuple[str, int, int], Evidence] = {}
    for member in members:
        for fact in member.facts:
            key = (fact.name, fact.unit, fact.value)
            kept = facts.get(key)
            if kept is None or (kept.percentile is None and fact.percentile is not None):
                facts[key] = fact
        for item in member.evidence:
            evidence[(item.file, item.start_line, item.end_line)] = item
    individual_scores = [member.score for member in members if member.score is not None]
    return primary.model_copy(
        update={
            "score": max(individual_scores, default=None),
            "facts": tuple(facts[key] for key in sorted(facts)),
            "evidence": tuple(evidence[key] for key in sorted(evidence)),
            "reference_ids": tuple(sorted({ref for m in members for ref in m.reference_ids})),
            "commits": tuple(sorted({sha for m in members for sha in m.commits})),
        }
    )

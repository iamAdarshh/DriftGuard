"""Drift between `pre_ai` and `head` (D6, PLAN 8.2-8.3), classified by fixed rules.

Inputs are the two analyses (same detector versions, equally long history
windows) and the node match with renames followed. Nothing is guessed: an old
node counts as the same new node only through `SnapshotMatch.nodes`.

"Drift isn't automatically bad" (D6.3):
- improvement: cycle broken or smaller, rule violations down, oversized component split
- erosion: new or larger cycle, rule violations up, oversized component grew further
- neutral: new arrows that follow the existing direction between modules

Code added since pre_ai is neutral when it is large or busy (a new class that is
already oversized, a hotspot in a new file): only existing code can erode.

Each dimension (structure, change risk) gets better / worse / mixed / unchanged
from size-adjusted measures (D6.2), not from raw event counts: the
repos grew 1.3-2.6x and hotspots / oversized components are each snapshot's top
percentiles, so counts grow with size. Cycles are measured as the share of
modules caught in them, the rest per 1k analysed lines. A measure moves when it changes by
more than BAND; the events stay as the evidence behind it. Every list is sorted
(non-negotiable 1).
"""

from typing import TYPE_CHECKING, Literal

import msgspec
import orjson

from driftguard.analyse.detectors.project_rule import BASELINES, documented_rule

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Sequence

    from driftguard.model.match import SnapshotMatch
    from driftguard.schema import Analysis, Finding

DRIFT_VERSION = "1"

Classification = Literal["improvement", "erosion", "neutral"]
Dimension = Literal["structure", "change_risk"]
Verdict = Literal["better", "worse", "mixed", "unchanged"]
EventKind = Literal[
    "cycle_appeared",
    "cycle_grew",
    "cycle_shrank",
    "cycle_broken",
    "rule_violations_up",
    "rule_violations_down",
    "oversized_entered",
    "oversized_grew",
    "oversized_split",
    "oversized_left",
    "hotspot_entered",
    "hotspot_left",
]
ArrowKind = Literal["added", "removed", "grown", "shrunk"]
# A measure per 1k lines must move by more than this share to count as better or
# worse; inside the band it is unchanged (noise does not decide a verdict).
BAND = 0.10
Trend = Literal["better", "worse", "unchanged"]
# Code that did not exist at pre_ai: being large or busy is not erosion of what
# was there (D6.3, like new arrows that come with a new module).
NEUTRAL_WHEN_NEW: frozenset[EventKind] = frozenset({"oversized_entered", "hotspot_entered"})

CLASSIFICATION: dict[EventKind, tuple[Classification, Dimension]] = {
    "cycle_appeared": ("erosion", "structure"),
    "cycle_grew": ("erosion", "structure"),
    "cycle_shrank": ("improvement", "structure"),
    "cycle_broken": ("improvement", "structure"),
    "rule_violations_up": ("erosion", "structure"),
    "rule_violations_down": ("improvement", "structure"),
    "oversized_entered": ("erosion", "structure"),
    "oversized_grew": ("erosion", "structure"),
    "oversized_split": ("improvement", "structure"),
    "oversized_left": ("neutral", "structure"),  # thresholds moved, the class did not shrink
    "hotspot_entered": ("erosion", "change_risk"),
    "hotspot_left": ("improvement", "change_risk"),
}


class _Struct(msgspec.Struct, frozen=True, kw_only=True):
    pass


class Event(_Struct, frozen=True):
    id: str  # `<kind>:<first node id>`, stable
    kind: EventKind
    classification: Classification
    dimension: Dimension
    nodes: tuple[str, ...]  # head ids; pre_ai ids for what no longer exists (sorted)
    before: float  # the measure on pre_ai (modules in the cycle, lines, uses)
    after: float
    findings: tuple[str, ...]  # finding ids at either snapshot (sorted)
    new_code: bool = False  # the node did not exist at pre_ai (nothing matches it)


class ArrowChange(_Struct, frozen=True):
    src: str  # head ids; pre_ai ids when an end no longer exists
    dst: str
    kind: ArrowKind
    classification: Classification
    before: int  # source files, 0 = the arrow did not exist
    after: int
    with_module_change: bool  # an end exists in only one snapshot


class Count(_Struct, frozen=True):
    before: float
    after: float
    before_per_1k: float  # per 1,000 analysed lines of that snapshot
    after_per_1k: float


class Summary(_Struct, frozen=True):
    lines: Count
    modules: Count
    module_arrows: Count
    arrows_added: int
    arrows_removed: int
    arrows_changed_per_1k: float  # (added + removed) per 1,000 head lines
    cycles: Count
    modules_in_cycles: Count
    hotspots: Count
    oversized: Count
    rule_violations: Count  # forbidden uses found by the documented-rule detector
    # Whether the repo's documented rule existed at each snapshot (None: not known).
    # Rule changes are classified only when it was documented at both.
    rule_documented: tuple[bool, bool] | None
    baseline_violations: Count | None  # the maintainers' own baseline, when the repo has one


MeasureUnit = Literal["per_1k_lines", "share_of_modules"]


class Measure(_Struct, frozen=True):
    """One size-adjusted measure behind a verdict (lower is better)."""

    name: str  # e.g. "modules_in_cycles"
    unit: MeasureUnit  # cycles: share of modules; the rest: per 1k analysed lines
    before: float
    after: float
    trend: Trend


class DimensionVerdict(_Struct, frozen=True):
    dimension: Dimension
    verdict: Verdict
    measures: tuple[Measure, ...]  # what the verdict is computed from
    improvements: int
    erosions: int
    events: tuple[str, ...]  # event ids behind the verdict (sorted)


class Drift(_Struct, frozen=True):
    version: str
    repo: str
    old_sha: str
    new_sha: str
    summary: Summary
    verdicts: tuple[DimensionVerdict, ...]  # structure, change_risk
    events: tuple[Event, ...]  # sorted by id
    arrows: tuple[ArrowChange, ...]  # sorted by (src, dst)


type ReadAt = Callable[[str, str], bytes | None]  # (sha, path) -> file bytes


def compute_drift(
    old: Analysis, new: Analysis, match: SnapshotMatch, read_at: ReadAt | None = None
) -> Drift:
    """Measure and classify the changes from `old` (pre_ai) to `new` (head)."""
    nodes = match.nodes
    old_lines, new_lines = _lines(old), _lines(new)
    old_cycles = _of_type(old, "dependency_cycle")
    new_cycles = _of_type(new, "dependency_cycle")

    events = [
        *_cycle_events(old_cycles, new_cycles, nodes),
        *_oversized_events(old, new, nodes),
        *_hotspot_events(old, new, nodes),
    ]
    events.sort(key=lambda e: e.id)
    arrows = _arrows(old, new, nodes, old_cycles, new_cycles)

    def count(before: float, after: float) -> Count:
        return Count(
            before=before,
            after=after,
            before_per_1k=_per_1k(before, old_lines),
            after_per_1k=_per_1k(after, new_lines),
        )

    added = sum(a.kind == "added" for a in arrows)
    removed = sum(a.kind == "removed" for a in arrows)
    baseline = _baseline(old, new, read_at)
    documented = _rule_documented(old, new, read_at)
    if documented == (True, True):
        events += _rule_events(old, new)
        events.sort(key=lambda e: e.id)
    summary = Summary(
        lines=count(old_lines, new_lines),
        modules=count(_level_count(old, "module"), _level_count(new, "module")),
        module_arrows=count(_module_edges(old), _module_edges(new)),
        arrows_added=added,
        arrows_removed=removed,
        arrows_changed_per_1k=_per_1k(added + removed, new_lines),
        cycles=count(len(old_cycles), len(new_cycles)),
        modules_in_cycles=count(
            sum(len(f.nodes) for f in old_cycles), sum(len(f.nodes) for f in new_cycles)
        ),
        hotspots=count(len(_of_type(old, "hotspot")), len(_of_type(new, "hotspot"))),
        oversized=count(
            len(_of_type(old, "oversized_component")), len(_of_type(new, "oversized_component"))
        ),
        rule_violations=count(_rule_uses(old), _rule_uses(new)),
        rule_documented=documented,
        baseline_violations=count(*baseline) if baseline is not None else None,
    )
    return Drift(
        version=DRIFT_VERSION,
        repo=new.meta.repo,
        old_sha=old.meta.sha,
        new_sha=new.meta.sha,
        summary=summary,
        verdicts=(
            verdict_for(
                "structure",
                events,
                {
                    # modules and lines grow differently: a cycle is measured
                    # against the modules it could have caught
                    "modules_in_cycles": (
                        "share_of_modules",
                        _share(summary.modules_in_cycles.before, summary.modules.before),
                        _share(summary.modules_in_cycles.after, summary.modules.after),
                    ),
                    "oversized": _rate(summary.oversized),
                    **(
                        {"rule_violations": _rate(summary.rule_violations)}
                        if documented == (True, True)
                        else {}
                    ),
                },
            ),
            verdict_for("change_risk", events, {"hotspots": _rate(summary.hotspots)}),
        ),
        events=tuple(events),
        arrows=tuple(arrows),
    )


# ------------------------------------------------------------------- events


def make_event(
    kind: EventKind,
    nodes: Iterable[str],
    before: float,
    after: float,
    findings: Iterable[str],
    *,
    new_code: bool = False,
) -> Event:
    classification, dimension = CLASSIFICATION[kind]
    if new_code and kind in NEUTRAL_WHEN_NEW:
        classification = "neutral"
    ordered = tuple(sorted(set(nodes)))
    return Event(
        id=f"{kind}:{ordered[0] if ordered else ''}",
        kind=kind,
        classification=classification,
        dimension=dimension,
        nodes=ordered,
        before=before,
        after=after,
        findings=tuple(sorted(set(findings))),
        new_code=new_code,
    )


def _cycle_events(
    old: Sequence[Finding], new: Sequence[Finding], nodes: dict[str, str]
) -> list[Event]:
    """A cycle is one strongly connected module set; old sets are mapped to head ids."""
    mapped = [(f, {nodes[m] for m in f.nodes if m in nodes}) for f in old]
    events: list[Event] = []
    for cycle in new:
        members = set(cycle.nodes)
        before = [(f, ids) for f, ids in mapped if len(ids & members) >= 2]
        size_before = sum(len(f.nodes) for f, _ in before)
        ids = [cycle.id, *(f.id for f, _ in before)]
        if not before:
            events.append(make_event("cycle_appeared", members, 0, len(members), ids))
        elif len(members) > size_before:
            events.append(make_event("cycle_grew", members, size_before, len(members), ids))
        elif len(members) < size_before:
            events.append(make_event("cycle_shrank", members, size_before, len(members), ids))
    for f, ids in mapped:
        if not any(len(ids & set(c.nodes)) >= 2 for c in new):
            events.append(make_event("cycle_broken", f.nodes, len(f.nodes), 0, [f.id]))
    return events


def _rule_events(old: Analysis, new: Analysis) -> list[Event]:
    before, after = _rule_uses(old), _rule_uses(new)
    if before == after:
        return []
    ids = [f.id for f in (*_of_type(old, "project_rule"), *_of_type(new, "project_rule"))]
    kind: EventKind = "rule_violations_up" if after > before else "rule_violations_down"
    return [make_event(kind, (), before, after, ids)]


def _oversized_events(old: Analysis, new: Analysis, nodes: dict[str, str]) -> list[Event]:
    old_lines = {n.id: n.metrics.lines for n in old.nodes}
    new_lines = {n.id: n.metrics.lines for n in new.nodes}
    before = {f.nodes[0]: f for f in _of_type(old, "oversized_component")}
    after = {f.nodes[0]: f for f in _of_type(new, "oversized_component")}
    was = {nodes[o]: o for o in before if o in nodes}
    existed = set(nodes.values())
    events: list[Event] = []
    old_of = {v: k for k, v in sorted(nodes.items())}  # head id -> a pre_ai id
    for node, f in after.items():
        if node not in was:
            prior = old_of.get(node)  # it existed, below the oversized threshold
            events.append(
                make_event(
                    "oversized_entered",
                    [node],
                    old_lines.get(prior, 0) if prior is not None else 0,
                    new_lines[node],
                    [f.id],
                    new_code=node not in existed,
                )
            )
            continue
        o = was[node]
        if new_lines[node] > old_lines[o]:
            ids = [f.id, before[o].id]
            events.append(make_event("oversized_grew", [node], old_lines[o], new_lines[node], ids))
    for o, f in before.items():
        node = nodes.get(o)
        if node is not None and node in after:
            continue
        lines_now = new_lines.get(node, 0) if node is not None else 0
        kind: EventKind = "oversized_split" if lines_now < old_lines[o] else "oversized_left"
        events.append(make_event(kind, [node or o], old_lines[o], lines_now, [f.id]))
    return events


def _hotspot_events(old: Analysis, new: Analysis, nodes: dict[str, str]) -> list[Event]:
    """Hotspots are the repo's top decile at each snapshot, so this is relative churn."""
    before = {f.nodes[0]: f for f in _of_type(old, "hotspot")}
    after = {f.nodes[0]: f for f in _of_type(new, "hotspot")}
    was = {nodes[o] for o in before if o in nodes}
    existed = set(nodes.values())
    events = [
        make_event("hotspot_entered", [node], 0, 1, [f.id], new_code=node not in existed)
        for node, f in after.items()
        if node not in was
    ]
    events += [
        make_event("hotspot_left", [nodes.get(o, o)], 1, 0, [f.id])
        for o, f in before.items()
        if nodes.get(o) not in after
    ]
    return events


def trend(before: float, after: float) -> Trend:
    """Better / worse / unchanged for one size-adjusted measure (lower is better)."""
    if before == 0:
        return "worse" if after > 0 else "unchanged"
    change = (after - before) / before
    return "worse" if change > BAND else "better" if change < -BAND else "unchanged"


def verdict_for(
    dimension: Dimension,
    events: Sequence[Event],
    measures: dict[str, tuple[MeasureUnit, float, float]],
) -> DimensionVerdict:
    """D6.3 per dimension, from size-adjusted measures (D6.2), not raw event counts.

    Raw counts grow with the repo (hotspots and oversized components are each
    snapshot's top percentiles), so the events are the evidence, not the verdict.
    `measures`: name -> (unit, before, after).
    """
    trends = tuple(
        Measure(name=name, unit=unit, before=before, after=after, trend=trend(before, after))
        for name, (unit, before, after) in sorted(measures.items())
    )
    moved = {m.trend for m in trends} - {"unchanged"}
    verdict: Verdict = (
        "mixed"
        if len(moved) == 2
        else "better"
        if "better" in moved
        else "worse"
        if moved
        else "unchanged"
    )
    mine = [e for e in events if e.dimension == dimension and e.classification != "neutral"]
    return DimensionVerdict(
        dimension=dimension,
        verdict=verdict,
        measures=trends,
        improvements=sum(e.classification == "improvement" for e in mine),
        erosions=sum(e.classification == "erosion" for e in mine),
        events=tuple(sorted(e.id for e in mine)),
    )


# ------------------------------------------------------------------- arrows


def _arrows(
    old: Analysis,
    new: Analysis,
    nodes: dict[str, str],
    old_cycles: Sequence[Finding],
    new_cycles: Sequence[Finding],
) -> list[ArrowChange]:
    """Module arrows, old ones in head ids. An arrow inside a cycle is part of it:
    adding one is erosion, removing one is improvement; others are neutral."""
    new_ids = {n.id for n in new.nodes}
    added_modules = {
        n.id for n in new.nodes if n.level == "module" and n.id not in set(nodes.values())
    }
    in_new_cycle = {m: f.id for f in new_cycles for m in f.nodes}
    in_old_cycle = {m: f.id for f in old_cycles for m in f.nodes}  # pre_ai ids
    in_old_cycle_now = {nodes[m]: c for m, c in in_old_cycle.items() if m in nodes}

    def same(cycles: dict[str, str], src: str, dst: str) -> bool:
        return src in cycles and cycles[src] == cycles.get(dst)

    before: dict[tuple[str, str], int] = {}
    lost: list[tuple[str, str, int]] = []
    for e in old.edges:
        if e.level != "module":
            continue
        src, dst = nodes.get(e.src), nodes.get(e.dst)
        if src is None or dst is None or src not in new_ids or dst not in new_ids:
            lost.append((e.src, e.dst, e.source_files))
            continue
        if src != dst:  # two old modules merged into one
            before[src, dst] = max(before.get((src, dst), 0), e.source_files)
    after = {(e.src, e.dst): e.source_files for e in new.edges if e.level == "module"}

    changes: list[ArrowChange] = []
    for (src, dst), files in after.items():
        was = before.get((src, dst), 0)
        if was == files:
            continue
        kind: ArrowKind = "added" if was == 0 else "grown" if files > was else "shrunk"
        cyclic = same(in_new_cycle, src, dst)
        changes.append(
            ArrowChange(
                src=src,
                dst=dst,
                kind=kind,
                classification="erosion" if kind == "added" and cyclic else "neutral",
                before=was,
                after=files,
                with_module_change=kind == "added" and bool({src, dst} & added_modules),
            )
        )
    for (src, dst), files in before.items():
        if (src, dst) in after:
            continue
        cyclic = same(in_old_cycle_now, src, dst)
        changes.append(
            ArrowChange(
                src=src,
                dst=dst,
                kind="removed",
                classification="improvement" if cyclic else "neutral",
                before=files,
                after=0,
                with_module_change=False,
            )
        )
    for src, dst, files in lost:
        cyclic = same(in_old_cycle, src, dst)
        changes.append(
            ArrowChange(
                src=src,
                dst=dst,
                kind="removed",
                classification="improvement" if cyclic else "neutral",
                before=files,
                after=0,
                with_module_change=True,
            )
        )
    return sorted(changes, key=lambda c: (c.src, c.dst, c.kind))


# ------------------------------------------------------------------ helpers


def _of_type(analysis: Analysis, kind: str) -> list[Finding]:
    return sorted((f for f in analysis.findings if f.type == kind), key=lambda f: f.id)


def _rule_uses(analysis: Analysis) -> float:
    return float(
        sum(
            fact.value
            for f in analysis.findings
            if f.type == "project_rule"
            for fact in f.facts
            if fact.name == "forbidden_uses"
        )
    )


def _lines(analysis: Analysis) -> float:
    return float(sum(lang.lines for lang in analysis.meta.languages))


def _level_count(analysis: Analysis, level: str) -> float:
    return float(sum(n.level == level for n in analysis.nodes))


def _module_edges(analysis: Analysis) -> float:
    return float(sum(e.level == "module" for e in analysis.edges))


def _share(part: float, whole: float) -> float:
    return round(part / whole, 6) if whole else 0.0


def _rate(count: Count) -> tuple[MeasureUnit, float, float]:
    return "per_1k_lines", count.before_per_1k, count.after_per_1k


def _per_1k(value: float, lines: float) -> float:
    return round(value / (lines / 1000), 6) if lines else 0.0


def _rule_documented(
    old: Analysis, new: Analysis, read_at: ReadAt | None
) -> tuple[bool, bool] | None:
    if read_at is None:
        return None
    reader = read_at

    def documented(sha: str) -> bool:
        return documented_rule(new.meta.repo, lambda path: reader(sha, path)) is not None

    return documented(old.meta.sha), documented(new.meta.sha)


def _baseline(old: Analysis, new: Analysis, read_at: ReadAt | None) -> tuple[float, float] | None:
    spec = BASELINES.get(new.meta.repo)
    if spec is None or read_at is None:
        return None
    path, rule = spec
    counts = [_baseline_count(read_at(a.meta.sha, path), rule) for a in (old, new)]
    if counts[0] is None or counts[1] is None:
        return None
    return counts[0], counts[1]


def _baseline_count(blob: bytes | None, rule: str) -> float | None:
    if blob is None:
        return None
    entries = orjson.loads(blob).get("violations", {})
    return float(sum(x.get("rule") == rule for items in entries.values() for x in items))

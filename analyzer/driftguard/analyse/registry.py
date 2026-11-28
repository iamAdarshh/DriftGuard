"""Stage 4 detector registry and Stage 5 ranking."""

from typing import TYPE_CHECKING, Protocol

from driftguard.analyse.detectors.dependency_cycle import DependencyCycleDetector
from driftguard.analyse.detectors.hotspot import HotspotDetector
from driftguard.analyse.detectors.oversized_component import OversizedComponentDetector
from driftguard.analyse.detectors.project_rule import ProjectRuleDetector
from driftguard.analyse.ranking import rank_findings

if TYPE_CHECKING:
    from collections.abc import Sequence

    from driftguard.pipeline import AnalysisContext
    from driftguard.schema import Finding


class Detector(Protocol):
    def detect(self, context: AnalysisContext) -> tuple[Finding, ...]: ...


DETECTORS: tuple[Detector, ...] = (
    DependencyCycleDetector(),
    HotspotDetector(),
    OversizedComponentDetector(),
    ProjectRuleDetector(),
)


def analyse_findings(context: AnalysisContext) -> tuple[tuple[Finding, ...], tuple[str, ...]]:
    candidates = tuple(finding for detector in DETECTORS for finding in detector.detect(context))
    return rank_findings(with_cohesion_tactic(candidates))


def with_cohesion_tactic(findings: Sequence[Finding]) -> tuple[Finding, ...]:
    """PLAN 4.3: a hotspot suggests "increase cohesion" only when its branch-heavy
    method also sits in an oversized component; otherwise it says "inspect first"."""
    oversized = {f.nodes[0] for f in findings if f.type == "oversized_component"}
    return tuple(
        f.model_copy(update={"tactics": ("increase_cohesion",)})
        if f.type == "hotspot" and f.nodes[0] in oversized
        else f
        for f in findings
    )

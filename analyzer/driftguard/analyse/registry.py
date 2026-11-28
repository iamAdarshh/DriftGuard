"""Stage 4 detector registry and Stage 5 ranking."""

from typing import TYPE_CHECKING, Protocol

from driftguard.analyse.detectors.dependency_cycle import DependencyCycleDetector
from driftguard.analyse.detectors.hotspot import HotspotDetector
from driftguard.analyse.detectors.oversized_component import OversizedComponentDetector
from driftguard.analyse.detectors.project_rule import ProjectRuleDetector
from driftguard.analyse.ranking import rank_findings

if TYPE_CHECKING:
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
    return rank_findings(candidates)

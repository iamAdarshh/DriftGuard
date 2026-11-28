"""Exercise judge behaviour with the shipped report and an offline gateway."""

from dataclasses import dataclass, field
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import TYPE_CHECKING

import orjson
import pytest
from typer.testing import CliRunner

from driftguard import schema
from driftguard.cli import app
from driftguard.emit.writer import analysis_hash
from driftguard.judge.evidence import make_packet
from driftguard.judge.gateway import Completion, GatewayError, Request
from driftguard.judge.service import Judge
from driftguard.judge.store import DAILY_BUDGET, JudgeStore, Pricing
from driftguard.model.types import Commit, History
from driftguard.pipeline import FIXTURES, Run, analyze_directory

if TYPE_CHECKING:
    from collections.abc import Callable

_CONTRACT = Path(__file__).parent / "contract"


@dataclass
class FakeGateway:
    identity: str = "offline"
    model: str = "test-model"
    tokens: int = 200
    error: bool = False
    judgement_overrides: dict[str, object] = field(default_factory=dict[str, object])
    summary_id: str | None = None
    requests: list[Request] = field(default_factory=list[Request])

    def count_input_tokens(self, request: Request) -> int:
        assert request.temperature == 0
        return self.tokens

    def complete(self, request: Request) -> Completion:
        self.requests.append(request)
        if self.error:
            raise GatewayError("offline timeout")
        packet = orjson.loads(request.evidence)
        if "judgements" in packet:
            answer = {
                "claims": [
                    {
                        "text": "Inspect the callers of the wide interface.",
                        "finding_id": self.summary_id or packet["judgements"][0]["finding_id"],
                    }
                ]
            }
        else:
            answer = {
                "maintenance_task": "Change the public interface",
                "interpretation": "The 2 incoming references show two callers.",
                "first_inspection": "Inspect caller use sites",
                "uncertainty": "A full split needs more evidence",
                "tactic": "split_module",
                "evidence_ids": sorted(packet["excerpts"])[:1],
                "effort": "medium",
                "effort_reason": "Two callers in one other module move to the split part.",
                **self.judgement_overrides,
            }
        return Completion(orjson.dumps(answer).decode(), 100, 25)


@pytest.fixture
def report() -> tuple[schema.Analysis, schema.ReferenceTable, History]:
    analysis = schema.Analysis.model_validate_json(
        (_CONTRACT / "example_analysis.json").read_bytes()
    )
    refs = schema.ReferenceTable.model_validate_json(
        (_CONTRACT / "example_references.json").read_bytes()
    )
    history = History(
        since="2025-11-26",
        until_sha=analysis.meta.sha,
        commits=(
            Commit(
                sha="d" * 40,
                timestamp=1,
                author="test@example.com",
                message="Group caller methods",
                files=(analysis.findings[0].evidence[0].file,),
            ),
        ),
        churn=(),
        renames=(),
        excluded_bulk=0,
        excluded_bot=0,
    )
    return analysis, refs, history


def read_blob(path: str) -> bytes | None:
    return b"package demo;\n" * 60 if path.endswith(".java") else None


def _judge(path: Path, gateway: FakeGateway) -> Judge:
    return Judge(gateway, JudgeStore(path / "judge.sqlite"), Pricing(Decimal(1), Decimal(2)))


def test_judge_preserves_hash_and_cached_rerun_has_no_gateway_calls(
    tmp_path: Path, report: tuple[schema.Analysis, schema.ReferenceTable, History]
) -> None:
    analysis, refs, history = report
    gateway = FakeGateway()
    first = _judge(tmp_path, gateway).enrich(analysis, refs, read_blob, history)
    assert first.findings[0].judgement is not None
    assert (first.findings[0].judgement.effort, first.findings[0].judgement.prompt_version) == (
        "medium",
        "judgement.v2",
    )
    assert first.summary is not None
    assert first.summary.finding_ids == analysis.ranking
    assert analysis_hash(first) == analysis_hash(analysis)
    assert len(gateway.requests) == 2
    packet = orjson.loads(gateway.requests[0].evidence)
    assert history.commits[0].message in gateway.requests[0].evidence
    assert "28: package demo;" in gateway.requests[0].evidence
    assert "r-000000000002" in packet["excerpts"]
    assert all(entry.cost_eur == 0.00015 and not entry.cached for entry in first.ai_ledger)

    rerun_gateway = FakeGateway()
    second = _judge(tmp_path, rerun_gateway).enrich(analysis, refs, read_blob, history)
    assert rerun_gateway.requests == []
    assert second.findings == first.findings and second.summary == first.summary
    assert all(entry.cached and entry.cost_eur == 0 for entry in second.ai_ledger)


@pytest.mark.parametrize(
    "overrides",
    [
        {"evidence_ids": ["unknown"]},
        {"tactic": "defer_binding"},
        {"interpretation": "No fact."},
        {"interpretation": "There are 20 incoming references."},
        {"maintenance_task": None},
        {"effort": None},  # schema 1.1 / prompt v2: effort is required
        {"effort": "huge"},
        {"effort_reason": "  "},
    ],
)
def test_invalid_judgement_is_billed_but_keeps_the_factual_card(
    tmp_path: Path,
    report: tuple[schema.Analysis, schema.ReferenceTable, History],
    overrides: dict[str, object],
) -> None:
    analysis, refs, history = report
    gateway = FakeGateway(judgement_overrides=overrides)
    judge = _judge(tmp_path, gateway)
    result = judge.enrich(analysis, refs, read_blob, history)
    assert result.findings == analysis.findings and result.summary is None
    assert len(result.ai_ledger) == 1 and result.ai_ledger[0].cost_eur > 0
    judge.enrich(analysis, refs, read_blob, history)
    assert len(gateway.requests) == 2


def test_invalid_summary_leaves_a_valid_abstention(
    tmp_path: Path, report: tuple[schema.Analysis, schema.ReferenceTable, History]
) -> None:
    analysis, refs, history = report
    gateway = FakeGateway(
        summary_id="unknown",
        judgement_overrides={"tactic": "insufficient_evidence", "evidence_ids": []},
    )
    result = _judge(tmp_path, gateway).enrich(analysis, refs, read_blob, history)
    judgement = result.findings[0].judgement
    assert judgement is not None and judgement.tactic == "insufficient_evidence"
    assert result.summary is None and len(result.ai_ledger) == 2


def test_timeout_reserves_spend_and_falls_back(
    tmp_path: Path, report: tuple[schema.Analysis, schema.ReferenceTable, History]
) -> None:
    analysis, refs, history = report
    judge = _judge(tmp_path, FakeGateway(error=True))
    result = judge.enrich(analysis, refs, read_blob, history)
    assert result.findings == analysis.findings and result.summary is None
    # the reservation: 200 input + the 2,048-token output cap (thinking counts as output)
    assert result.ai_ledger[0].cost_eur == 0.004296


@pytest.mark.parametrize("tokens", [3_001, 0, 200])
def test_oversized_packet_or_missing_source_never_dispatches(
    tmp_path: Path,
    report: tuple[schema.Analysis, schema.ReferenceTable, History],
    tokens: int,
) -> None:
    analysis, refs, history = report
    gateway = FakeGateway(tokens=tokens)
    reader: Callable[[str], bytes | None] = read_blob if tokens != 200 else lambda _: None
    assert _judge(tmp_path, gateway).enrich(analysis, refs, reader, history).ai_ledger == ()
    assert gateway.requests == []


def test_shared_budget_is_reserved_before_dispatch(
    tmp_path: Path, report: tuple[schema.Analysis, schema.ReferenceTable, History]
) -> None:
    analysis, refs, history = report
    gateway = FakeGateway()
    judge = _judge(tmp_path, gateway)
    other = JudgeStore(judge.store.path)
    day = datetime.now(UTC).date()
    reserved = other.reserve(day, "one", DAILY_BUDGET)
    assert reserved is not None
    assert other.reserve(day, "one", 0) is None
    assert judge.enrich(analysis, refs, read_blob, history).ai_ledger == ()
    assert gateway.requests == []
    other.finish(reserved, 0, None)
    assert len(judge.enrich(analysis, refs, read_blob, history).ai_ledger) == 2


def test_only_top_five_findings_are_sent(
    tmp_path: Path, report: tuple[schema.Analysis, schema.ReferenceTable, History]
) -> None:
    analysis, refs, history = report
    findings = tuple(
        analysis.findings[0].model_copy(update={"id": f"finding-{i}"}) for i in range(6)
    )
    ranked = tuple(finding.id for finding in findings[:5])
    analysis = analysis.model_copy(update={"findings": findings, "ranking": ranked})
    gateway = FakeGateway()
    result = _judge(tmp_path, gateway).enrich(analysis, refs, read_blob, history)
    assert len(gateway.requests) == 6
    assert result.findings[-1].judgement is None
    assert tuple(entry.finding_id for entry in result.ai_ledger) == (*ranked, None)
    assert analysis_hash(result) == analysis_hash(analysis)


def test_cli_no_judge_bypasses_an_injected_gateway(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    judge = _judge(tmp_path, FakeGateway())
    seen: list[Judge | None] = []

    def analyze(*_args: object, judge: Judge | None = None, **_options: object) -> Run:
        seen.append(judge)
        return analyze_directory(FIXTURES / "clean-chain", "clean-chain", workers=1)

    monkeypatch.setattr("driftguard.cli.analyze", analyze)
    args = ["analyze", "artemis", "--out", str(tmp_path)]
    runner = CliRunner()
    assert runner.invoke(app, args, obj=judge).exit_code == 0
    assert runner.invoke(app, [*args, "--no-judge"], obj=judge).exit_code == 0
    assert seen == [judge, None]


def test_packets_bound_long_methods_and_large_cycles() -> None:
    finding = schema.Finding(
        id="hotspot:class:a",
        type="hotspot",
        label="maintenance_hypothesis",
        dimension="change_risk",
        level="class",
        title="A changed often",
        group="group:g",
        nodes=tuple(f"module:m{i:02d}" for i in range(33)),
        evidence=(schema.Evidence(file="A.java", start_line=5, end_line=104),),
        facts=(schema.Fact(name="method_branches", value=170, unit="branches"),),
        first_inspection="Inspect A.java:5.",
    )
    source = tuple(f"line {n}" for n in range(1, 121))
    history = History(
        since="2025-01-01",
        until_sha="0" * 40,
        commits=(),
        churn=(),
        renames=(),
        excluded_bulk=0,
        excluded_bot=0,
    )
    packet, evidence = make_packet(
        finding, {}, lambda _: source, history, context_lines=0, commit_limit=0, max_lines=20
    )
    data = orjson.loads(orjson.dumps(packet))  # plain JSON types, as the model sees it
    (excerpt,) = data["excerpts"].values()
    assert excerpt["lines"][0] == "5: line 5" and excerpt["lines"][19] == "24: line 24"
    assert excerpt["lines"][-1] == "... 80 more lines to 104"
    assert data["node_count"] == 33 and len(data["nodes"]) == 12
    assert evidence == frozenset({"span:A.java:5-104"})

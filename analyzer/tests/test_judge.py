"""Exercise judge behaviour with the shipped report and an offline gateway."""

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from threading import Event
from typing import TYPE_CHECKING

import orjson
import pytest
from typer.testing import CliRunner

from driftguard import schema
from driftguard.cli import app
from driftguard.emit.writer import analysis_hash, dumps
from driftguard.judge.evidence import make_packet
from driftguard.judge.explain import Explainer, Selection, Snapshot
from driftguard.judge.gateway import Completion, GatewayError, Request
from driftguard.judge.grounding import Excerpt, validate_report, verified_metrics
from driftguard.judge.onboarding import Guidance, draft_guidance
from driftguard.judge.service import Judge
from driftguard.judge.store import DAILY_BUDGET, JudgeStore, Pricing
from driftguard.model.types import Commit, History
from driftguard.pipeline import FIXTURES, Run, analyze_directory

if TYPE_CHECKING:
    from collections.abc import Callable

_CONTRACT = Path(__file__).parent / "contract"
_GUIDANCE = {
    "domainNotes": ["Billing owns invoice creation."],
    "suggestedRules": ["Check direct imports that cross the billing boundary."],
    "reviewFocus": ["Explain impact on invoice changes."],
}


@dataclass
class FakeGateway:
    identity: str = "offline"
    model: str = "test-model"
    tokens: int = 200
    error: bool = False
    judgement_overrides: dict[str, object] = field(default_factory=dict[str, object])
    explanation_overrides: dict[str, object] = field(default_factory=dict[str, object])
    summary_id: str | None = None
    draft_overrides: dict[str, object] = field(default_factory=dict[str, object])
    requests: list[Request] = field(default_factory=list[Request])
    counts: int = 0
    generating: Event | None = None
    release: Event | None = None

    def count_input_tokens(self, request: Request) -> int:
        self.counts += 1
        assert request.temperature == 0
        return self.tokens

    def complete(self, request: Request) -> Completion:
        self.requests.append(request)
        if self.error:
            raise GatewayError("offline timeout")
        packet = orjson.loads(request.evidence)
        answer: dict[str, object]
        if "context" in packet:
            answer = {**_GUIDANCE, **self.draft_overrides}
        elif "packet" in packet:
            if self.generating is not None and self.release is not None:
                self.generating.set()
                assert self.release.wait(5)
            excerpts = packet["packet"]["excerpts"]
            source_id = min(excerpts)
            if "verified_metrics" in packet:
                excerpt = excerpts[source_id]
                answer = {
                    "answer": "Callers may need review when changing the interface.",
                    "metric_id": "incoming_references",
                    "witnesses": [
                        {
                            "evidence_id": source_id,
                            "line": excerpt["span"]["start_line"],
                            "quote": excerpt["lines"][0].partition(": ")[2],
                        }
                    ],
                    "insufficient_evidence": False,
                }
            else:
                answer = {
                    "answer": "The 2 incoming references make interface changes harder to trace.",
                    "evidence_ids": [source_id],
                    "insufficient_evidence": False,
                }
            if "permitted_fix_tactics" in packet:
                answer.setdefault("tactic", "none")
            answer.update(self.explanation_overrides)
        elif "judgements" in packet:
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
    assert first.summary is not None
    assert first.summary.finding_ids == analysis.ranking
    assert analysis_hash(first) == analysis_hash(analysis)
    assert len(gateway.requests) == 2
    packet = orjson.loads(gateway.requests[0].evidence)
    assert history.commits[0].message in gateway.requests[0].evidence
    assert "28: package demo;" in gateway.requests[0].evidence
    ref = next(ref for ref in packet["references"] if ref["id"] == "r-000000000002")
    assert ref["evidence_id"] in packet["excerpts"]
    assert all(entry.cost_eur == 0.00015 and not entry.cached for entry in first.ai_ledger)

    rerun_gateway = FakeGateway()
    second = _judge(tmp_path, rerun_gateway).enrich(analysis, refs, read_blob, history)
    assert rerun_gateway.requests == []
    assert rerun_gateway.counts == 0
    assert second.findings == first.findings and second.summary == first.summary
    assert all(entry.cached and entry.cost_eur == 0 for entry in second.ai_ledger)


def test_onboarding_draft_is_bounded_validated_and_cached(tmp_path: Path) -> None:
    gateway = FakeGateway()
    judge = _judge(tmp_path, gateway)
    args = {
        "repo": "billing",
        "sha": "b" * 40,
        "context": "  Invoices are the boundary we want to review.  ",
    }
    modules = [f"module-{i:02d}" for i in range(30)]
    guidance = draft_guidance(judge, **args, modules=modules)
    assert guidance.model_dump(mode="json", by_alias=True) == _GUIDANCE
    assert draft_guidance(judge, **args, modules=modules[::-1]) == guidance
    assert len(gateway.requests) == gateway.counts == 1
    with closing(sqlite3.connect(judge.store.path)) as db:
        rows = db.execute(
            "SELECT repo, sha, model, input_tokens, output_tokens, cost_eur, cached "
            "FROM onboarding_usage ORDER BY id"
        ).fetchall()
    assert rows == [
        (args["repo"], args["sha"], gateway.model, 100, 25, 0.00015, 0),
        (args["repo"], args["sha"], gateway.model, 100, 25, 0.0, 1),
    ]
    packet = orjson.loads(gateway.requests[0].evidence)
    assert packet == {
        "repo": args["repo"],
        "snapshot": args["sha"],
        "context": args["context"].strip(),
        "modules": modules[:24],
    }

    invalid = FakeGateway(draft_overrides={"domainNotes": ["x" * 201]})
    judge = _judge(tmp_path / "invalid", invalid)
    for _ in range(2):
        with pytest.raises(GatewayError, match="enter guidance manually"):
            draft_guidance(judge, **args, modules=modules)
    assert len(invalid.requests) == 2
    with closing(sqlite3.connect(judge.store.path)) as db:
        rows = db.execute("SELECT output_tokens, cached FROM onboarding_usage").fetchall()
    assert rows == [(25, 0), (25, 0)]

    capped = _judge(tmp_path / "capped", gateway)
    assert capped.store.reserve(datetime.now(UTC).date(), "already reserved", DAILY_BUDGET)
    with pytest.raises(GatewayError, match="enter guidance manually"):
        draft_guidance(capped, **args, modules=modules)
    assert len(gateway.requests) == 1


def test_approved_guidance_reaches_judge_and_summary_without_changing_facts(
    tmp_path: Path, report: tuple[schema.Analysis, schema.ReferenceTable, History]
) -> None:
    analysis, refs, history = report
    gateway = FakeGateway()
    judge = _judge(tmp_path, gateway)
    original = judge.enrich(analysis, refs, read_blob, history)
    original_judgement = original.findings[0].judgement
    assert original_judgement is not None
    original_packet = judge.store.get_packet(
        analysis.meta.repo,
        analysis.meta.sha,
        analysis.ranking[0],
        original_judgement.model_dump_json(),
    )
    assert original_packet is not None
    defaults = gateway.requests[:]
    gateway.judgement_overrides = {"first_inspection": "Inspect billing call sites."}

    custom_judge = replace(judge, guidance=Guidance.model_validate(_GUIDANCE))
    custom = custom_judge.enrich(analysis, refs, read_blob, history)
    custom_judgement = custom.findings[0].judgement
    assert custom_judgement is not None and custom_judgement != original_judgement
    assert custom.summary is not None
    assert original.ranking == custom.ranking and analysis_hash(original) == analysis_hash(custom)
    assert len(gateway.requests) == 4
    for default, request in zip(defaults, gateway.requests[2:], strict=True):
        assert "review_guidance" not in orjson.loads(default.evidence)
        assert request.instructions.startswith(default.instructions)
        assert "Suggested rules are advisory." in request.instructions
        assert orjson.loads(request.evidence)["review_guidance"] == _GUIDANCE
        assert judge.request_key(default) != judge.request_key(request)
    assert (
        judge.store.get_packet(
            analysis.meta.repo,
            analysis.meta.sha,
            analysis.ranking[0],
            original_judgement.model_dump_json(),
        )
        == original_packet
    )
    assert custom_judge.enrich(analysis, refs, read_blob, history).findings == custom.findings
    assert judge.enrich(analysis, refs, read_blob, history).findings == original.findings
    assert len(gateway.requests) == 4


def test_guidance_preserves_pipeline_hash_and_reference_bytes(tmp_path: Path) -> None:
    profile = Guidance.model_validate(_GUIDANCE)
    gateway = FakeGateway()
    judge = _judge(tmp_path, gateway)
    fixture = FIXTURES / "dependency-cycle"
    baseline = analyze_directory(fixture, "dependency-cycle", workers=1, judge=judge)
    customized = analyze_directory(
        fixture, "dependency-cycle", workers=2, judge=replace(judge, guidance=profile)
    )
    assert baseline.hash == customized.hash
    assert baseline.analysis.ranking == customized.analysis.ranking
    assert dumps(baseline.references) == dumps(customized.references)
    assert any("review_guidance" in orjson.loads(request.evidence) for request in gateway.requests)


@pytest.mark.parametrize(
    "overrides",
    [
        {"evidence_ids": ["unknown"]},
        {"tactic": "defer_binding"},
        {"interpretation": "No fact."},
        {"interpretation": "There are 20 incoming references."},
        {"maintenance_task": None},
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
    assert len(result.ai_ledger) == 1
    cost = result.ai_ledger[0].cost_eur
    assert cost is not None and cost > 0
    judge.enrich(analysis, refs, read_blob, history)
    assert len(gateway.requests) == 2


def test_abstention_is_excluded_from_summary(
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
    assert result.summary is None and len(result.ai_ledger) == 1


def test_invalid_summary_leaves_valid_judgement(
    tmp_path: Path, report: tuple[schema.Analysis, schema.ReferenceTable, History]
) -> None:
    analysis, refs, history = report
    gateway = FakeGateway(summary_id="unknown")
    result = _judge(tmp_path, gateway).enrich(analysis, refs, read_blob, history)
    assert result.findings[0].judgement is not None
    assert result.summary is None and len(result.ai_ledger) == 2


@pytest.mark.parametrize("mode", ["issue", "issue-fix"])
def test_explanation_accepts_a_long_cycle_id(mode: str) -> None:
    finding_id = "cycle:" + "+".join(
        f"module:src/main/java/de/tum/cit/aet/artemis/component{number}" for number in range(33)
    )
    assert len(finding_id) > 1024
    payload = {"repo": "artemis", "sha": "a" * 40, "finding_id": finding_id, "mode": mode}
    assert Selection.model_validate_json(orjson.dumps(payload)).finding_id == finding_id
    assert Selection.model_validate(payload).finding_id == finding_id


def test_explanations_require_click_and_share_one_generation(
    tmp_path: Path, report: tuple[schema.Analysis, schema.ReferenceTable, History]
) -> None:
    analysis, refs, history = report
    generating, release = Event(), Event()
    gateway = FakeGateway(generating=generating, release=release)
    judge = _judge(tmp_path, gateway)
    saved = judge.enrich(analysis, refs, read_blob, history)
    repo, sha = saved.meta.repo, saved.meta.sha
    output = tmp_path / repo / sha / "analysis.json"
    output.parent.mkdir(parents=True)
    output.write_text(saved.model_dump_json(), encoding="utf-8")
    selection = Selection(repo=repo, sha=sha, finding_id=saved.ranking[0], mode="inspect")
    explainer = Explainer(judge, tmp_path)
    assert explainer.answer(selection, generate=False) == {"state": "idle"}
    assert len(gateway.requests) == 2
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(explainer.answer, selection, generate=True)
        try:
            assert generating.wait(5)
            assert explainer.answer(selection, generate=True) == {"state": "pending"}
        finally:
            release.set()
        result = future.result(timeout=5)
    assert result["state"] == "ready" and result["cached"] is False
    assert result["citations"]
    assert explainer.answer(selection, generate=False) == {**result, "cached": True}
    assert explainer.answer(selection, generate=True) == {**result, "cached": True}
    assert len(gateway.requests) == 3
    assert explainer.usage(Snapshot(repo=repo, sha=sha))[0]["input_tokens"] == 100


def test_report_uses_pinned_context_even_if_the_saved_judgement_was_rejected(
    tmp_path: Path, report: tuple[schema.Analysis, schema.ReferenceTable, History]
) -> None:
    analysis, refs, history = report
    gateway = FakeGateway(judgement_overrides={"tactic": "increase_cohesion"})
    judge = _judge(tmp_path, gateway)
    saved = judge.enrich(analysis, refs, read_blob, history)
    assert saved.findings[0].judgement is None
    repo, sha = saved.meta.repo, saved.meta.sha
    output = tmp_path / repo / sha / "analysis.json"
    output.parent.mkdir(parents=True)
    output.write_text(saved.model_dump_json(), encoding="utf-8")
    explainer = Explainer(judge, tmp_path)
    finding = saved.ranking[0]
    issue = Selection(repo=repo, sha=sha, finding_id=finding, mode="issue")
    fix = Selection(repo=repo, sha=sha, finding_id=finding, mode="issue-fix")

    assert explainer.answer(issue, generate=False) == {"state": "idle"}
    reply = explainer.answer(issue, generate=True)
    assert reply["state"] == "ready"
    assert reply["answer"] == (
        "Callers may need review when changing the interface "
        "(2 references from outside the component's module)."
    )
    assert reply["citations"]
    assert explainer.answer(issue, generate=True)["cached"] is True
    assert explainer.answer(fix, generate=True)["state"] == "ready"
    assert len(gateway.requests) == 3
    context = orjson.loads(gateway.requests[-1].evidence)
    assert "judgement" not in context
    assert context["verified_metrics"]["incoming_references"] == (
        "2 references from outside the component's module"
    )
    assert context["permitted_fix_tactics"] == ["split_module"]
    assert context["packet"]["snapshot"] == sha
    assert context["packet"]["excerpts"] and context["packet"]["commits"]
    assert gateway.requests[-1].instructions != gateway.requests[-2].instructions


def test_report_checks_metrics_and_exact_source_lines() -> None:
    excerpts = {
        "left": Excerpt(
            span=schema.Evidence(file="Left.java", start_line=7, end_line=8),
            lines=["7: import example.Right;", "8: class Left {}"],
        ),
        "right": Excerpt(
            span=schema.Evidence(file="Right.java", start_line=10, end_line=10),
            lines=["10: import example.Left;"],
        ),
    }
    metrics = verified_metrics((schema.Fact(name="module_count", value=33, unit="modules"),))
    valid = {
        "answer": "Changing either module import may need coordinated edits.",
        "metric_id": "module_count",
        "witnesses": [
            {"evidence_id": "left", "line": 7, "quote": "import example.Right;"},
            {"evidence_id": "right", "line": 10, "quote": "import example.Left;"},
        ],
        "insufficient_evidence": False,
    }
    reply = validate_report(orjson.dumps(valid).decode(), excerpts, metrics, None)
    assert (
        reply.answer
        == "Changing either module import may need coordinated edits (cycle spans 33 modules)."
    )
    assert [span.start_line for span in reply.citations] == [7, 10]

    invalid: tuple[tuple[dict[str, object], str], ...] = (
        ({"metric_id": "latency"}, "verified metric"),
        ({"answer": "The account module has 33 modules."}, "number outside"),
        ({"answer": "The cycle adds 20 ms."}, "number outside"),
        ({"witnesses": []}, "omitted a supporting source quote"),
        (
            {
                "witnesses": [
                    {"evidence_id": "unknown", "line": 7, "quote": "import example.Right;"}
                ]
            },
            "excerpt outside",
        ),
        (
            {"witnesses": [{"evidence_id": "left", "line": 9, "quote": "import example.Right;"}]},
            "line outside",
        ),
        (
            {"witnesses": [{"evidence_id": "left", "line": 8, "quote": "import example.Right;"}]},
            "text absent",
        ),
    )
    for changes, expected in invalid:
        with pytest.raises(ValueError, match=expected):
            validate_report(orjson.dumps({**valid, **changes}).decode(), excerpts, metrics, None)

    with pytest.raises(ValueError, match="allowed remedies"):
        raw = orjson.dumps({**valid, "tactic": "split_module"}).decode()
        validate_report(raw, excerpts, metrics, ("restrict_dependencies",))

    with pytest.raises(ValueError, match="code beyond imports"):
        raw = orjson.dumps({**valid, "tactic": "restrict_dependencies"}).decode()
        validate_report(raw, excerpts, metrics, ("restrict_dependencies",))


def test_timeout_reserves_spend_and_falls_back(
    tmp_path: Path, report: tuple[schema.Analysis, schema.ReferenceTable, History]
) -> None:
    analysis, refs, history = report
    judge = _judge(tmp_path, FakeGateway(error=True))
    result = judge.enrich(analysis, refs, read_blob, history)
    assert result.findings == analysis.findings and result.summary is None
    assert result.ai_ledger[0].cost_eur == 0.001736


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


@pytest.mark.parametrize(
    ("fixture", "kind"),
    [
        ("dependency-cycle", "dependency_cycle"),
        ("artemis-entity-manager", "project_rule"),
        ("oversized-component", "oversized_component"),
    ],
)
def test_cli_judge_fixture_sends_pinned_witnesses(tmp_path: Path, fixture: str, kind: str) -> None:
    gateway = FakeGateway()
    result = CliRunner().invoke(
        app,
        ["analyze", f"fixture-{fixture}", "--judge", "--out", str(tmp_path), "--workers", "1"],
        obj=_judge(tmp_path, gateway),
    )
    assert result.exit_code == 0, result.output
    packets = [orjson.loads(request.evidence) for request in gateway.requests]
    packet = next(item for item in packets if item.get("type") == kind)
    assert packet["snapshot"] and packet["facts"] and packet["excerpts"]
    if kind == "project_rule":
        assert any(item["span"]["file"].endswith(".md") for item in packet["excerpts"].values())
    elif kind == "dependency_cycle":
        assert len(packet["excerpts"]) == 3


def test_hotspot_cites_only_the_bounded_method_excerpt(
    report: tuple[schema.Analysis, schema.ReferenceTable, History],
) -> None:
    analysis, _, history = report
    finding = analysis.findings[0].model_copy(
        update={
            "type": "hotspot",
            "reference_ids": (),
            "evidence": (schema.Evidence(file="Service.java", start_line=120, end_line=188),),
        }
    )
    packet, citations = make_packet(
        finding,
        {},
        lambda _: tuple("sample" for _ in range(200)),
        history,
        context_lines=0,
        commit_limit=0,
        excerpt_lines=8,
    )
    assert packet["type"] == "hotspot"
    assert citations == {"span:Service.java:120-127"}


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

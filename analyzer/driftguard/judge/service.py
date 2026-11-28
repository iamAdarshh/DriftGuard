"""Optional interpretation of ranked findings, with validated evidence and a spend cap."""

import hashlib
import re
import sqlite3
from dataclasses import dataclass
from datetime import UTC, datetime
from functools import cache, partial
from importlib.resources import files
from typing import TYPE_CHECKING

import orjson
from pydantic import BaseModel, ConfigDict, Field

from driftguard import schema
from driftguard.judge.evidence import make_packet
from driftguard.judge.gateway import GatewayError, Request
from driftguard.judge.store import DAILY_BUDGET, MICRO_EUROS

if TYPE_CHECKING:
    from collections.abc import Callable

    from driftguard.judge.gateway import Completion, Gateway
    from driftguard.judge.store import JudgeStore, Pricing
    from driftguard.model.types import History

MAX_INPUT_TOKENS = 3_000  # per-finding evidence packet (PLAN 6.1)
# The one synthesis call restates up to five validated judgements, no source.
MAX_SUMMARY_INPUT_TOKENS = 4_000
MAX_OUTPUT_TOKENS = 2_048  # reply plus the model's thinking, which counts as output
_JUDGE_VERSION = "judgement.v2"  # v2 adds effort (schema 1.1)
_SUMMARY_VERSION = "summary.v2"  # v2: compact judgements, with effort
# Packets shrink until they fit MAX_INPUT_TOKENS: context lines, commits, then
# lines per excerpt (a 170-branch method does not fit whole).
_SHRINK: tuple[tuple[int, int, int | None], ...] = (
    (10, 5, None),
    (0, 5, 80),
    (0, 3, 40),
    (0, 0, 20),
)


class _Claim(BaseModel):
    model_config = ConfigDict(extra="forbid")

    finding_id: str
    text: str = Field(min_length=1)


class _Claims(BaseModel):
    model_config = ConfigDict(extra="forbid")

    claims: tuple[_Claim, ...] = Field(min_length=1)


@cache
def _prompt(version: str) -> str:
    return (
        files("driftguard.judge").joinpath("prompts", f"{version}.md").read_text(encoding="utf-8")
    )


def _request(version: str, evidence: object) -> Request:
    return Request(
        _prompt(version),
        orjson.dumps(evidence, option=orjson.OPT_SORT_KEYS).decode(),
        MAX_OUTPUT_TOKENS,
    )


def _mentions_fact(interpretation: str, facts: tuple[schema.Fact, ...]) -> bool:
    text = interpretation.lower().replace("_", " ")
    return any(
        f.name.replace("_", " ") in text
        and re.search(rf"(?<![\w.]){re.escape(format(f.value, '.15g'))}(?!\w|\.\d)", text)
        for f in facts
    )


def _judgement(
    raw: str, finding: schema.Finding, evidence: frozenset[str], model: str
) -> schema.Judgement:
    parsed: object = orjson.loads(raw)
    if not isinstance(parsed, dict):
        raise ValueError("expected a judgement object")
    response = schema.Judgement.model_validate(
        {**parsed, "model": model, "prompt_version": _JUDGE_VERSION}
    )
    if not evidence.issuperset(response.evidence_ids):
        raise ValueError("judgement cites evidence outside the request")
    if response.tactic not in (*finding.tactics, "none", "insufficient_evidence"):
        raise ValueError("judgement proposes a disallowed tactic")
    if not all(
        field.strip()
        for field in (
            response.maintenance_task,
            response.interpretation,
            response.first_inspection,
            response.uncertainty,
        )
    ):
        raise ValueError("judgement has an empty field")
    if response.effort is None or not (response.effort_reason or "").strip():
        raise ValueError("judgement needs an effort and its reason")
    if response.tactic != "insufficient_evidence" and (
        not response.evidence_ids or not _mentions_fact(response.interpretation, finding.facts)
    ):
        raise ValueError("judgement needs a source citation and a measured fact")
    return response


def _summary(raw: str, ranked: tuple[str, ...], model: str) -> schema.Summary:
    claims = _Claims.model_validate_json(raw).claims
    if any(claim.finding_id not in ranked or not claim.text.strip() for claim in claims):
        raise ValueError("summary claim needs an accepted finding and text")
    cited = {claim.finding_id for claim in claims}
    return schema.Summary(
        text="\n".join(f"{claim.text.strip()} [{claim.finding_id}]" for claim in claims),
        finding_ids=tuple(fid for fid in ranked if fid in cited),
        model=model,
        prompt_version=_SUMMARY_VERSION,
    )


@dataclass(frozen=True, slots=True)
class Judge:
    gateway: Gateway
    store: JudgeStore
    pricing: Pricing

    def enrich(
        self,
        analysis: schema.Analysis,
        references: schema.ReferenceTable,
        read_blob: Callable[[str], bytes | None],
        history: History,
    ) -> schema.Analysis:
        """Attach optional interpretations while preserving the deterministic report."""
        if (references.repo, references.sha) != (analysis.meta.repo, analysis.meta.sha):
            return analysis
        if history.until_sha != analysis.meta.sha or not analysis.ranking:
            return analysis

        @cache
        def read_source(path: str) -> tuple[str, ...]:
            blob = read_blob(path)
            return () if blob is None else tuple(blob.decode("utf-8", "replace").splitlines())

        findings = {finding.id: finding for finding in analysis.findings}
        needed = {ref for fid in analysis.ranking for ref in findings[fid].reference_ids}
        by_id = {ref.id: ref for ref in references.references if ref.id in needed}
        ledger: list[schema.LedgerEntry] = []
        accepted: dict[str, schema.Judgement] = {}
        for fid in dict.fromkeys(analysis.ranking):
            finding = findings[fid]
            try:
                for context_lines, commit_limit, max_lines in _SHRINK:
                    packet, evidence = make_packet(
                        finding,
                        by_id,
                        read_source,
                        history,
                        context_lines=context_lines,
                        commit_limit=commit_limit,
                        max_lines=max_lines,
                    )
                    if not evidence:
                        break
                    packet["snapshot"] = analysis.meta.sha
                    request = _request(_JUDGE_VERSION, packet)
                    input_tokens = self.gateway.count_input_tokens(request)
                    if 0 < input_tokens <= MAX_INPUT_TOKENS:
                        result = self._dispatch(
                            request,
                            input_tokens,
                            _JUDGE_VERSION,
                            fid,
                            ledger,
                            partial(
                                _judgement,
                                finding=finding,
                                evidence=evidence,
                                model=self.gateway.model,
                            ),
                        )
                        if result is not None:
                            accepted[fid] = result
                        break
            except GatewayError, sqlite3.Error:
                continue

        summary = None
        if accepted:
            try:
                summary_request = _request(
                    _SUMMARY_VERSION,
                    {
                        "snapshot": analysis.meta.sha,
                        # only what a summary may restate (no evidence ids,
                        # model names or effort reasons): it must fit the cap
                        "judgements": [
                            {
                                "finding_id": fid,
                                **judgement.model_dump(
                                    include={
                                        "maintenance_task",
                                        "interpretation",
                                        "uncertainty",
                                        "tactic",
                                        "effort",
                                    }
                                ),
                            }
                            for fid, judgement in accepted.items()
                        ],
                    },
                )
                input_tokens = self.gateway.count_input_tokens(summary_request)
                if 0 < input_tokens <= MAX_SUMMARY_INPUT_TOKENS:
                    summary = self._dispatch(
                        summary_request,
                        input_tokens,
                        _SUMMARY_VERSION,
                        None,
                        ledger,
                        lambda raw: _summary(raw, tuple(accepted), self.gateway.model),
                    )
            except GatewayError, sqlite3.Error:
                pass

        return analysis.model_copy(
            update={
                "findings": tuple(
                    f.model_copy(update={"judgement": accepted.get(f.id)})
                    for f in analysis.findings
                ),
                "summary": summary,
                "ai_ledger": tuple(ledger),
            }
        )

    def _dispatch[T](
        self,
        request: Request,
        input_tokens: int,
        version: str,
        finding_id: str | None,
        ledger: list[schema.LedgerEntry],
        validate: Callable[[str], T],
    ) -> T | None:
        key = hashlib.sha256(
            orjson.dumps(
                (
                    self.gateway.identity,
                    self.gateway.model,
                    version,
                    request.instructions,
                    request.evidence,
                    request.temperature,
                    request.max_output_tokens,
                )
            )
        ).hexdigest()
        cached = self.store.get(key)
        if cached is not None:
            try:
                result = validate(cached.text)
            except ValueError:
                return None
            ledger.append(
                self._entry(finding_id, cached.input_tokens, cached.output_tokens, 0, True)
            )
            return result

        output_tokens = request.max_output_tokens
        cost = self.pricing.cost(input_tokens, output_tokens)
        reservation = self.store.reserve(datetime.now(UTC).date(), key, cost)
        if reservation is None:
            return None

        accepted: Completion | None = None
        invalid_usage = False
        try:
            response = self.gateway.complete(request)
            if not (
                0 <= response.input_tokens <= input_tokens
                and 0 <= response.output_tokens <= output_tokens
            ):
                # An adapter which violates a reservation cannot make further paid calls that day.
                invalid_usage = True
                return None
            input_tokens, output_tokens = response.input_tokens, response.output_tokens
            cost = self.pricing.cost(input_tokens, output_tokens)
            result = validate(response.text)
            accepted = response
            return result
        except GatewayError, ValueError:
            return None
        finally:
            ledger.append(self._entry(finding_id, input_tokens, output_tokens, cost, False))
            self.store.finish(reservation, DAILY_BUDGET if invalid_usage else cost, accepted)

    def _entry(
        self, fid: str | None, input_tokens: int, output_tokens: int, cost: int, cached: bool
    ) -> schema.LedgerEntry:
        return schema.LedgerEntry(
            purpose="summary" if fid is None else "judge",
            finding_id=fid,
            model=self.gateway.model,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cost_eur=cost / MICRO_EUROS,
            cached=cached,
        )

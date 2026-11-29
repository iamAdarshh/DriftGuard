"""Optional interpretation of ranked findings, with validated evidence and a spend cap."""

import hashlib
import re
import sqlite3
from dataclasses import dataclass, replace
from datetime import UTC, datetime, tzinfo
from functools import cache, partial
from importlib.resources import files
from typing import TYPE_CHECKING, Literal

import orjson
from pydantic import BaseModel, ConfigDict, Field

from driftguard import schema
from driftguard.judge.evidence import make_packet
from driftguard.judge.gateway import GatewayError, Request
from driftguard.judge.store import DAILY_BUDGET, MICRO_EUROS

if TYPE_CHECKING:
    from collections.abc import Callable

    from driftguard.judge.gateway import Completion, Gateway
    from driftguard.judge.onboarding import Guidance
    from driftguard.judge.store import ExplainSlot, JudgeStore, Pricing
    from driftguard.model.types import History

MAX_INPUT_TOKENS = 3_000
_JUDGE_VERSION = "judgement.v2"
_SUMMARY_VERSION = "summary.v2"


def concise(text: str, *, sentences: int = 2) -> bool:
    return (
        bool(text.strip())
        and len(text.split()) <= 50
        and len(re.split(r"[.!?]+\s+(?=\S)", text.strip())) <= sentences
        and "\n" not in text
    )


def object_shape(**properties: dict[str, object]) -> dict[str, object]:
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


_STRING: dict[str, object] = {"type": "string"}
_JUDGE_SHAPE = object_shape(
    maintenance_task=_STRING,
    interpretation=_STRING,
    first_inspection=_STRING,
    uncertainty=_STRING,
    tactic=_STRING,
    evidence_ids={"type": "array", "items": _STRING},
)


class _Claim(BaseModel):
    model_config = ConfigDict(extra="forbid")

    finding_id: str
    text: str = Field(min_length=1)


class _Claims(BaseModel):
    model_config = ConfigDict(extra="forbid")

    claims: tuple[_Claim, ...] = Field(min_length=1, max_length=3)


@cache
def _prompt(version: str) -> str:
    return (
        files("driftguard.judge").joinpath("prompts", f"{version}.md").read_text(encoding="utf-8")
    )


def mentions_fact(
    interpretation: str,
    facts: tuple[schema.Fact, ...],
    *,
    allow_unit: bool = False,
) -> bool:
    text = interpretation.lower().replace("_", " ")
    return any(
        (f.name.replace("_", " ") in text or (allow_unit and f.unit in text))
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
    if not concise(response.interpretation) or not all(
        concise(field)
        for field in (
            response.maintenance_task,
            response.first_inspection,
            response.uncertainty,
        )
    ):
        raise ValueError("judgement needs concise, nonempty fields")
    if response.tactic != "insufficient_evidence" and (
        not response.evidence_ids or not mentions_fact(response.interpretation, finding.facts)
    ):
        raise ValueError("judgement needs a source citation and a measured fact")
    return response


def _summary(raw: str, ranked: tuple[str, ...], model: str) -> schema.Summary:
    claims = _Claims.model_validate_json(raw).claims
    if any(
        claim.finding_id not in ranked or not concise(claim.text, sentences=1) for claim in claims
    ) or len({claim.finding_id for claim in claims}) != len(claims):
        raise ValueError("summary claims must cite distinct accepted findings and be concise")
    by_id = {claim.finding_id: claim.text.strip() for claim in claims}
    cited = tuple(fid for fid in ranked if fid in by_id)
    return schema.Summary(
        text="\n".join(f"{by_id[fid]} [{fid}]" for fid in cited),
        finding_ids=cited,
        model=model,
        prompt_version=_SUMMARY_VERSION,
    )


@dataclass(frozen=True, slots=True)
class Judge:
    gateway: Gateway
    store: JudgeStore
    pricing: Pricing
    budget_zone: tzinfo = UTC
    currency: Literal["USD", "EUR"] = "EUR"
    max_output_tokens: int = 768
    warn: Callable[[str], object] | None = None
    guidance: Guidance | None = None

    def request(self, version: str, evidence: object, output: dict[str, object]) -> Request:
        return Request(
            _prompt(version),
            orjson.dumps(evidence, option=orjson.OPT_SORT_KEYS).decode(),
            self.max_output_tokens,
            output_schema=output,
        )

    def _review_request(
        self, version: str, evidence: dict[str, object], output: dict[str, object]
    ) -> Request:
        if self.guidance is None:
            return self.request(version, evidence, output)
        request = self.request(
            version,
            {**evidence, "review_guidance": self.guidance.model_dump(by_alias=True)},
            output,
        )
        instructions = request.instructions + "\n\n" + _prompt("review-guidance.v1")
        return replace(request, instructions=instructions)

    def request_key(self, request: Request) -> str:
        return hashlib.sha256(
            orjson.dumps(
                (
                    self.gateway.identity,
                    self.gateway.model,
                    request.instructions,
                    request.evidence,
                    request.temperature,
                    request.max_output_tokens,
                    request.output_schema,
                ),
                option=orjson.OPT_SORT_KEYS,
            )
        ).hexdigest()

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
            try:
                result = self._judge_finding(
                    analysis, findings[fid], by_id, read_source, history, ledger
                )
            except GatewayError as exc:
                if self.warn:
                    self.warn(str(exc))
                break
            except sqlite3.Error:
                if self.warn:
                    self.warn("The local judge database is unavailable.")
                break
            if result is not None:
                accepted[fid] = result

        summary = None
        substantive = {
            fid: judgement
            for fid, judgement in accepted.items()
            if judgement.tactic != "insufficient_evidence"
        }
        if substantive:
            try:
                summary_request = self._review_request(
                    _SUMMARY_VERSION,
                    {
                        "snapshot": analysis.meta.sha,
                        "judgements": [
                            {"finding_id": fid, **judgement.model_dump()}
                            for fid, judgement in substantive.items()
                        ],
                    },
                    _Claims.model_json_schema(),
                )
                summary = self.dispatch(
                    summary_request,
                    None,
                    ledger,
                    lambda raw: _summary(raw, tuple(substantive), self.gateway.model),
                )
            except GatewayError, sqlite3.Error:
                if self.warn:
                    self.warn("The repository summary was unavailable.")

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

    def _judge_finding(
        self,
        analysis: schema.Analysis,
        finding: schema.Finding,
        references: dict[str, schema.Reference],
        read_source: Callable[[str], tuple[str, ...]],
        history: History,
        ledger: list[schema.LedgerEntry],
    ) -> schema.Judgement | None:
        candidates: dict[str, tuple[Request, frozenset[str]]] = {}
        for context, commits, lines in ((10, 5, 40), (0, 5, 40), (0, 0, 16), (0, 0, 8)):
            packet, evidence = make_packet(
                finding,
                references,
                read_source,
                history,
                context_lines=context,
                commit_limit=commits,
                excerpt_lines=lines,
            )
            if not evidence:
                return None
            packet["snapshot"] = analysis.meta.sha
            request = self._review_request(_JUDGE_VERSION, packet, _JUDGE_SHAPE)
            candidates[self.request_key(request)] = (request, evidence)

        # Check all packet variants before asking the provider to count anything.
        chosen: Request | None = None
        result: schema.Judgement | None = None
        for key, (request, evidence) in candidates.items():
            cached = self.store.get(key)
            if cached is not None:
                result = _judgement(cached.text, finding, evidence, self.gateway.model)
                ledger.append(
                    self.entry(finding.id, cached.input_tokens, cached.output_tokens, 0, True)
                )
                chosen = request
                break
        if chosen is None:
            for request, evidence in candidates.values():
                count = self.gateway.count_input_tokens(request)
                if 0 < count <= MAX_INPUT_TOKENS:
                    result = self.dispatch(
                        request,
                        finding.id,
                        ledger,
                        partial(
                            _judgement, finding=finding, evidence=evidence, model=self.gateway.model
                        ),
                        input_tokens=count,
                    )
                    chosen = request
                    break
        if chosen is not None and self.guidance is None:
            self.store.save_packet(
                analysis.meta.repo,
                analysis.meta.sha,
                finding.id,
                result.model_dump_json() if result else "",
                chosen.evidence,
            )
        return result

    def dispatch[T](
        self,
        request: Request,
        finding_id: str | None,
        ledger: list[schema.LedgerEntry],
        validate: Callable[[str], T],
        *,
        input_tokens: int | None = None,
        slot: ExplainSlot | None = None,
    ) -> T | None:
        key = self.request_key(request)
        cached = self.store.get(key)
        if cached is not None:
            try:
                result = validate(cached.text)
            except ValueError:
                return None
            ledger.append(
                self.entry(finding_id, cached.input_tokens, cached.output_tokens, 0, True)
            )
            return result

        if input_tokens is None:
            input_tokens = self.gateway.count_input_tokens(request)
        if not 0 < input_tokens <= MAX_INPUT_TOKENS:
            return None
        output_tokens = request.max_output_tokens
        cost = self.pricing.cost(input_tokens, output_tokens)
        reservation = self.store.reserve(datetime.now(self.budget_zone).date(), key, cost, slot)
        if reservation is None:
            return None

        accepted: Completion | None = None
        dispatched = True
        invalid_usage = False
        try:
            try:
                response = self.gateway.complete(request)
                actual = (response.input_tokens, response.output_tokens)
            except GatewayError as exc:
                dispatched = exc.dispatched
                actual = exc.usage
                response = None
                if self.warn:
                    self.warn(str(exc))

            if actual is not None:
                if not (0 <= actual[0] <= input_tokens and 0 <= actual[1] <= output_tokens):
                    invalid_usage = True
                    return None
                input_tokens, output_tokens = actual
                cost = self.pricing.cost(input_tokens, output_tokens)
            if response is None:
                return None
            result = validate(response.text)
            accepted = response
            return result
        except ValueError:
            return None
        finally:
            if dispatched:
                ledger.append(self.entry(finding_id, input_tokens, output_tokens, cost, False))
            self.store.finish(
                reservation,
                DAILY_BUDGET if invalid_usage else cost if dispatched else 0,
                accepted,
                tokens=(input_tokens, output_tokens),
                dispatched=dispatched,
            )

    def cost_amount(self, micro_units: int) -> float:
        return round(micro_units / MICRO_EUROS, 6)

    def entry(
        self, fid: str | None, input_tokens: int, output_tokens: int, cost: int, cached: bool
    ) -> schema.LedgerEntry:
        return schema.LedgerEntry(
            purpose="summary" if fid is None else "judge",
            finding_id=fid,
            model=self.gateway.model,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cost_eur=self.cost_amount(cost) if self.currency == "EUR" else None,
            cost_usd=self.cost_amount(cost) if self.currency == "USD" else None,
            cached=cached,
        )

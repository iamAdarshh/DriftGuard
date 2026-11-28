"""Validate report claims against the measured facts and pinned source packet."""

import re
from dataclasses import dataclass

import orjson
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from driftguard import schema
from driftguard.judge.service import concise

_NUMBER = re.compile(r"(?<!\w)\d+(?:[.,]\d+)*(?!\w)")
_METRIC_TEXT = {
    "file_churn": "{value} in the file",
    "forbidden_uses": "boundary crossings measured at {value}",
    "incoming_references": "{count} references from outside the component's module",
    "loc": "component size of {value}",
    "method_branches": "{value} in the measured method",
    "module_count": "cycle spans {value}",
    "outside_modules": "{count} external module dependents of the cycle",
    "qualifying_commits": "{value} touching the file",
    "type_only_hops": "{count} type-only edges in the cycle",
    "witness_file_commits": "{value} touching the cycle's witness files",
}


class Excerpt(BaseModel):
    span: schema.Evidence
    lines: list[str]


class _Witness(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    evidence_id: str
    line: int
    quote: str


class ReportAnswer(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    answer: str
    metric_id: str
    witnesses: list[_Witness] = Field(max_length=2)
    insufficient_evidence: bool


class ReportFixAnswer(ReportAnswer):
    tactic: str


@dataclass(frozen=True, slots=True)
class CitedAnswer:
    answer: str
    citations: tuple[schema.Evidence, ...]
    insufficient_evidence: bool


def verified_metrics(facts: tuple[schema.Fact, ...]) -> dict[str, str]:
    """Render scope from the detector's metric name as well as its value."""
    return {
        fact.name: template.format(
            count=f"{fact.value:.15g}", value=f"{fact.value:.15g} {fact.unit}"
        )
        for fact in facts
        if (template := _METRIC_TEXT.get(fact.name)) is not None
    }


def report_context(
    raw_packet: str, metrics: dict[str, str], tactics: tuple[str, ...] | None
) -> dict[str, object]:
    packet: dict[str, object] = orjson.loads(raw_packet)
    # The stable finding ID repeats the module paths already in nodes.
    packet.pop("finding", None)
    packet.pop("allowed_tactics", None)
    context: dict[str, object] = {"packet": packet, "verified_metrics": metrics}
    if tactics is not None:
        context["permitted_fix_tactics"] = tactics
    return context


def validate_report(
    raw: str,
    excerpts: dict[str, Excerpt],
    metrics: dict[str, str],
    tactics: tuple[str, ...] | None,
) -> CitedAnswer:
    response_type = ReportAnswer if tactics is None else ReportFixAnswer
    try:
        reply = response_type.model_validate_json(raw)
    except ValidationError:
        # Never write the model's raw output or supplied source into the log.
        raise ValueError("Response did not match the report schema.") from None

    answer = reply.answer.strip()
    if _NUMBER.search(answer):
        raise ValueError("Response contains a number outside the verified metric.")
    metric = metrics.get(reply.metric_id)
    if metric is None and not (reply.insufficient_evidence and not reply.metric_id):
        raise ValueError("Response did not use one verified metric.")
    if not answer:
        raise ValueError("Response was empty.")
    if metric is not None:
        answer = f"{answer.rstrip('.')} ({metric})."
    if not concise(answer, sentences=1 if tactics is None else 2) or (
        tactics is None and len(answer.split()) > 35
    ):
        raise ValueError("Response exceeded the report length limit or was empty.")

    if isinstance(reply, ReportFixAnswer) and (
        reply.tactic not in (*(tactics or ()), "none")
        or (reply.insufficient_evidence and reply.tactic != "none")
    ):
        raise ValueError("Response proposed a tactic outside the finding's allowed remedies.")
    if not reply.insufficient_evidence and not reply.witnesses:
        raise ValueError("Response omitted a supporting source quote.")

    citations: list[schema.Evidence] = []
    cites_code_beyond_imports = False
    for witness in reply.witnesses:
        excerpt = excerpts.get(witness.evidence_id)
        if excerpt is None:
            raise ValueError("Response cited an excerpt outside the packet.")
        span = excerpt.span
        offset = witness.line - span.start_line
        if not (0 <= offset < len(excerpt.lines) and witness.line <= span.end_line):
            raise ValueError("Response cited a line outside the supplied excerpt.")
        quote = witness.quote.strip()
        source = excerpt.lines[offset].partition(": ")[2]
        if len(quote) < 8 or quote not in source or not any(char.isalnum() for char in quote):
            raise ValueError("Response quoted text absent from the cited source line.")
        if not source.lstrip().startswith(("import ", "from ")):
            cites_code_beyond_imports = True
        citation = schema.Evidence(file=span.file, start_line=witness.line, end_line=witness.line)
        if citation not in citations:
            citations.append(citation)
    if (
        isinstance(reply, ReportFixAnswer)
        and reply.tactic != "none"
        and (len(citations) < 2 or not cites_code_beyond_imports)
    ):
        raise ValueError(
            "A suggested change needs two supporting lines, including code beyond imports."
        )
    return CitedAnswer(answer, tuple(citations), reply.insufficient_evidence)

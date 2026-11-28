"""Local explanation API for ranked findings with saved judge evidence."""

import sqlite3
from contextlib import suppress
from dataclasses import dataclass
from functools import lru_cache
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock
from typing import TYPE_CHECKING, Literal
from urllib.parse import parse_qs, urlsplit

import orjson
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from driftguard import schema
from driftguard.judge.gateway import GatewayError
from driftguard.judge.grounding import (
    CitedAnswer,
    Excerpt,
    ReportAnswer,
    ReportFixAnswer,
    report_context,
    validate_report,
    verified_metrics,
)
from driftguard.judge.service import concise, mentions_fact
from driftguard.judge.store import ExplainSlot

if TYPE_CHECKING:
    from pathlib import Path

    from driftguard.judge.service import Judge

type Mode = Literal["explain", "inspect", "fix", "issue", "issue-fix"]
_REPO = r"^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$"
_SHA = r"^[a-f0-9]{40}$"
_ORIGINS = {f"http://{host}:{port}" for host in ("127.0.0.1", "localhost") for port in (5173, 4173)}
_MAX_REQUEST_BYTES = 4096
_REPORT_VERSIONS: dict[Mode, str] = {"issue": "issue.v4", "issue-fix": "issue-fix.v5"}
_ANALYSIS_LOCK = Lock()


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    repo: str = Field(pattern=_REPO)
    sha: str = Field(pattern=_SHA)
    # Cycle IDs concatenate the participating module paths.
    finding_id: str = Field(min_length=1, max_length=_MAX_REQUEST_BYTES)
    mode: Mode


class Snapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    repo: str = Field(pattern=_REPO)
    sha: str = Field(pattern=_SHA)


class _Packet(BaseModel):
    excerpts: dict[str, Excerpt] = Field(min_length=1)


class _Answer(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    answer: str
    evidence_ids: list[str]
    insufficient_evidence: bool


@lru_cache(maxsize=4)
def _analysis(path: Path, _mtime: int) -> schema.Analysis:
    return schema.Analysis.model_validate_json(path.read_bytes())


def _validate(
    raw: str,
    packet: _Packet,
    finding: schema.Finding,
    mode: Mode,
) -> CitedAnswer:
    reply = _Answer.model_validate_json(raw)
    if (
        not concise(reply.answer)
        or not set(reply.evidence_ids).issubset(packet.excerpts)
        or (not reply.insufficient_evidence and not reply.evidence_ids)
    ):
        raise ValueError("Explanation lacks concise, cited evidence.")
    if not reply.insufficient_evidence:
        if mode == "explain" and not mentions_fact(reply.answer, finding.facts, allow_unit=True):
            raise ValueError("The explanation needs a measured fact.")
        if mode == "inspect" and len(reply.evidence_ids) != 1:
            raise ValueError("The answer needs one source citation.")
    return CitedAnswer(
        reply.answer,
        tuple(packet.excerpts[key].span for key in dict.fromkeys(reply.evidence_ids)),
        reply.insufficient_evidence,
    )


@dataclass(frozen=True, slots=True)
class Explainer:
    judge: Judge
    results: Path

    def answer(self, selection: Selection, *, generate: bool) -> dict[str, object]:
        path = self.results / selection.repo / selection.sha / "analysis.json"
        try:
            # A report click requests several findings from the same snapshot at once.
            with _ANALYSIS_LOCK:
                analysis = _analysis(path, path.stat().st_mtime_ns)
        except OSError, ValidationError:
            return {"state": "unavailable"}
        report_mode = selection.mode in _REPORT_VERSIONS
        ranking = analysis.ranking[:5] if report_mode else analysis.ranking
        if (analysis.meta.repo, analysis.meta.sha) != (
            selection.repo,
            selection.sha,
        ) or selection.finding_id not in ranking:
            return {"state": "unavailable"}
        finding = next(
            (item for item in analysis.findings if item.id == selection.finding_id), None
        )
        if finding is None or (finding.judgement is None and not report_mode):
            return {"state": "unavailable"}
        judgement = finding.judgement
        raw_packet = self.judge.store.get_packet(
            selection.repo,
            selection.sha,
            finding.id,
            judgement.model_dump_json() if judgement else "",
        )
        if raw_packet is None:
            return {"state": "unavailable"}
        packet = _Packet.model_validate_json(raw_packet)
        if selection.mode == "fix" and judgement and judgement.tactic not in finding.tactics:
            citation = next(iter(judgement.evidence_ids), next(iter(packet.excerpts)))
            return {
                "state": "inspect",
                "answer": judgement.first_inspection,
                "citations": [packet.excerpts[citation].span.model_dump()],
            }

        tactics = tuple(
            tactic
            for tactic in finding.tactics
            if tactic != "increase_cohesion" or (judgement and judgement.tactic == tactic)
        )
        report_tactics = tactics if selection.mode == "issue-fix" else None
        metrics = verified_metrics(finding.facts) if report_mode else {}
        versioned_mode = _REPORT_VERSIONS.get(selection.mode, selection.mode)
        answer_model = ReportFixAnswer if report_tactics is not None else ReportAnswer
        request = self.judge.request(
            f"explain-{versioned_mode}" if report_mode else f"explain-{selection.mode}.v1",
            report_context(raw_packet, metrics, report_tactics)
            if report_mode
            else {
                "packet": orjson.loads(raw_packet),
                "judgement": judgement.model_dump() if judgement else None,
            },
            (answer_model if report_mode else _Answer).model_json_schema(),
        )
        slot = ExplainSlot(selection.repo, selection.sha, finding.id, versioned_mode)

        def validate(raw: str) -> CitedAnswer:
            if not report_mode:
                return _validate(raw, packet, finding, selection.mode)
            try:
                return validate_report(raw, packet.excerpts, metrics, report_tactics)
            except ValueError as exc:
                if self.judge.warn:
                    rank = ranking.index(finding.id) + 1
                    self.judge.warn(f"{selection.repo} {selection.mode} finding #{rank}: {exc}")
                raise

        def render(reply: CitedAnswer, *, cached: bool) -> dict[str, object]:
            return {
                "state": "ready",
                "answer": reply.answer,
                "citations": [citation.model_dump() for citation in reply.citations],
                "insufficient_evidence": reply.insufficient_evidence,
                "cached": cached,
                "model": self.judge.gateway.model,
            }

        key = self.judge.request_key(request)
        existing = self.judge.store.explanation(slot, key)
        if existing is not None:
            pending, completion = existing
            if completion is not None:
                return render(validate(completion.text), cached=True)
            return {"state": "pending" if pending else "exhausted"}
        if not generate:
            return {"state": "idle"}

        ledger: list[schema.LedgerEntry] = []
        result = self.judge.dispatch(
            request,
            finding.id,
            ledger,
            validate,
            slot=slot,
        )
        if result is not None:
            return render(result, cached=all(entry.cached for entry in ledger))
        existing = self.judge.store.explanation(slot, key)
        if existing is not None:
            pending, completion = existing
            if completion is not None:
                return render(validate(completion.text), cached=True)
            return {"state": "pending" if pending else "exhausted"}
        return {
            "state": "error",
            "message": "The request could not be sent within the judge limits.",
        }

    def usage(self, snapshot: Snapshot) -> list[dict[str, object]]:
        return [
            {
                "finding_id": finding,
                "mode": mode.partition(".")[0],
                "input_tokens": inputs,
                "output_tokens": outputs,
                "cost_usd": self.judge.cost_amount(cost),
            }
            for finding, mode, inputs, outputs, cost in self.judge.store.explanation_usage(
                snapshot.repo, snapshot.sha
            )
        ]


def serve(explainer: Explainer) -> None:
    class Handler(BaseHTTPRequestHandler):
        def _json(self, status: int, body: object) -> None:
            payload = orjson.dumps(body)
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            with suppress(BrokenPipeError, ConnectionResetError):
                self.wfile.write(payload)

        def do_GET(self) -> None:
            try:
                url = urlsplit(self.path)
                entries = parse_qs(url.query, max_num_fields=4)
                if any(len(value) != 1 for value in entries.values()):
                    raise ValueError
                query = {key: value[0] for key, value in entries.items()}
                if url.path == "/api/explain":
                    self._json(
                        200, explainer.answer(Selection.model_validate(query), generate=False)
                    )
                elif url.path == "/api/explain/usage":
                    self._json(200, explainer.usage(Snapshot.model_validate(query)))
                else:
                    self._json(404, {"state": "unavailable"})
            except ValueError, sqlite3.Error:
                self._json(400, {"state": "error", "message": "The local report is unavailable."})

        def do_POST(self) -> None:
            if (
                self.path != "/api/explain"
                or self.headers.get("Origin") not in _ORIGINS
                or self.headers.get_content_type() != "application/json"
            ):
                self._json(403, {"state": "unavailable"})
                return
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if not 0 < length <= _MAX_REQUEST_BYTES:
                    raise ValueError
                self.connection.settimeout(5)
                selection = Selection.model_validate_json(self.rfile.read(length))
                self._json(200, explainer.answer(selection, generate=True))
            except GatewayError as exc:
                self._json(503, {"state": "error", "message": str(exc)})
            except OSError, ValueError, sqlite3.Error:
                self._json(400, {"state": "error", "message": "The explanation is unavailable."})

        def log_message(self, format: str, *args: object) -> None:
            pass

    with ThreadingHTTPServer(("127.0.0.1", 8765), Handler) as server:
        server.serve_forever()

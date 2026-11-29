"""Serve optional onboarding and isolated analysis runs to the local viewer."""

import logging
import re
import sqlite3
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import suppress
from dataclasses import replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock
from typing import TYPE_CHECKING, Literal, Self
from uuid import uuid4

import orjson
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from driftguard import schema
from driftguard.config import load_corpus
from driftguard.emit.writer import analysis_hash
from driftguard.git.run import GitError, git
from driftguard.judge.check24 import load_judge
from driftguard.judge.gateway import GatewayError
from driftguard.judge.onboarding import MAX_CONTEXT_CHARS, Guidance, draft_guidance
from driftguard.pipeline import CACHE, CORPUS, RESULTS, ROOT, analyze, write

if TYPE_CHECKING:
    from pathlib import Path

    from driftguard.config import Corpus, RepoConfig
    from driftguard.judge.service import Judge
    from driftguard.pipeline import Run

PORT = 8766
_HOSTS = {f"{host}:{port}" for host in ("127.0.0.1", "localhost") for port in (PORT, 4173, 5174)}
_ORIGINS = {f"http://{host}:{port}" for host in ("127.0.0.1", "localhost") for port in (4173, 5174)}
_PREFIX = "/api/onboarding"
_RUN_PATH = re.compile(rf"{_PREFIX}/runs/([0-9a-f]{{32}})(/result)?")
_MAX_REQUEST_BYTES = 16_384
_MAX_ACTIVE_RUNS = 4
_LOG = logging.getLogger(__name__)


class _Selection(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")

    repo: str = Field(min_length=1, max_length=120)
    sha: str = Field(pattern=r"^[0-9a-f]{40}$")


class _Draft(_Selection):
    context: str = Field(min_length=1, max_length=MAX_CONTEXT_CHARS, pattern=r"\S")


class _Approval(_Selection):
    guidance: Guidance


class _Status(BaseModel):
    id: str
    state: Literal["queued", "running", "ready", "error"]
    message: str | None = None


class _RequestError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status


def _judge() -> Judge:
    return load_judge(CACHE / "judge-check24.sqlite", dotenv=ROOT / ".env")


def _modules(repo: RepoConfig) -> tuple[str, ...]:
    # Local inventory only. Read directory names from the pinned tree when cached.
    known = [group.name for group in repo.groups]
    known.extend(repo.modules)
    with suppress(GitError, OSError):
        raw = git(
            CACHE / "repos" / repo.id, "ls-tree", "-d", "-z", "--name-only", repo.snapshots.head
        )
        known.extend(raw.decode("utf-8", "replace").split("\x00"))
    return tuple(dict.fromkeys(name.strip()[:120] for name in known if name.strip()))[:40]


def _baseline_matches(repo: RepoConfig, baseline: Path, run: Run) -> bool:
    directory = baseline / repo.id / repo.snapshots.head
    if not ((directory / "stability.json").is_file() or any(directory.glob("drift-*.json"))):
        return False
    try:
        analysis = schema.Analysis.model_validate_json((directory / "analysis.json").read_bytes())
        return analysis_hash(analysis) == run.hash
    except OSError, ValidationError:
        return False


def _project(repo: RepoConfig, directory: Path, *, baseline: bool) -> object:
    command = [
        sys.executable,
        str(ROOT / "viewerv2" / "scripts" / "make_data.py"),
        "--run",
        str(directory),
        "--repo",
        repo.id,
        "--sha",
        repo.snapshots.head,
    ]
    if baseline:
        command.append("--baseline")
    payload = subprocess.run(command, check=True, stdout=subprocess.PIPE, timeout=120).stdout
    return orjson.loads(payload)


def _write_json(path: Path, data: bytes) -> None:
    pending = path.with_suffix(".tmp")
    pending.write_bytes(data)
    pending.replace(path)


class _Onboarding:
    def __init__(self, corpus: Corpus, results: Path) -> None:
        self.corpus = corpus
        self.results = results
        self._lock = Lock()
        self._pending: dict[str, _Status] = {}
        self._queue = ThreadPoolExecutor(max_workers=1, thread_name_prefix="onboarding")

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_exc: object) -> None:
        self._queue.shutdown(cancel_futures=True)

    def _repo(self, selection: _Selection) -> RepoConfig:
        try:
            repo = self.corpus.repo(selection.repo)
        except KeyError as exc:
            raise _RequestError(404, "This repository is unavailable for customization.") from exc
        if repo.snapshots.head != selection.sha:
            raise _RequestError(409, "This commit is stale. Refresh the repository data and retry.")
        return repo

    def draft(self, request: _Draft) -> Guidance:
        repo = self._repo(request)
        try:
            return draft_guidance(
                _judge(),
                repo=repo.id,
                sha=repo.snapshots.head,
                context=request.context,
                modules=_modules(repo),
            )
        except (GatewayError, sqlite3.Error) as exc:
            raise _RequestError(
                503, "AI suggestions are unavailable. You can enter guidance manually."
            ) from exc

    def enqueue(self, request: _Approval) -> _Status:
        repo = self._repo(request)
        with self._lock:
            if len(self._pending) >= _MAX_ACTIVE_RUNS:
                raise _RequestError(429, "The analysis queue is full. Try again shortly.")
            status = _Status(id=uuid4().hex, state="queued")
            directory = self.results / "onboarding" / status.id
            directory.mkdir(parents=True)
            self._pending[status.id] = status
            self._queue.submit(self._run, repo, request.guidance, status.id, directory)
            return status

    def status(self, run_id: str) -> _Status:
        with self._lock:
            pending = self._pending.get(run_id)
        if pending:
            return pending
        path = self.results / "onboarding" / run_id / "status.json"
        try:
            return _Status.model_validate_json(path.read_bytes())
        except FileNotFoundError as exc:
            raise _RequestError(404, "This customized run is unavailable.") from exc

    def result(self, run_id: str) -> bytes:
        if self.status(run_id).state != "ready":
            raise _RequestError(409, "This customized run is not ready.")
        return (self.results / "onboarding" / run_id / "result.json").read_bytes()

    def _run(self, repo: RepoConfig, guidance: Guidance, run_id: str, directory: Path) -> None:
        with self._lock:
            self._pending[run_id] = _Status(id=run_id, state="running")
        try:
            warning = False

            def warn(_message: str) -> None:
                nonlocal warning
                warning = True

            try:
                judge = replace(_judge(), guidance=guidance, warn=warn)
            except GatewayError, sqlite3.Error:
                judge = None
                warning = True
            run = analyze(repo, judge=judge)
            write(run, directory)
            has_baseline = _baseline_matches(repo, self.results, run)
            payload = {
                "repo": _project(repo, directory, baseline=has_baseline),
                "profile": guidance.model_dump(by_alias=True),
            }
            message = None
            if warning or (
                run.analysis.ranking
                and (
                    run.analysis.summary is None
                    or sum(finding.judgement is not None for finding in run.analysis.findings)
                    < len(run.analysis.ranking)
                )
            ):
                message = "Some AI commentary was unavailable. The factual analysis is complete."
            if message:
                payload["message"] = message
            _write_json(directory / "result.json", orjson.dumps(payload))
            status = _Status(id=run_id, state="ready", message=message)
        except Exception:
            _LOG.exception("Customized analysis failed for %s", repo.id)
            status = _Status(
                id=run_id, state="error", message="Analysis could not finish. Try again."
            )

        try:
            _write_json(
                directory / "status.json", status.model_dump_json(exclude_none=True).encode()
            )
        finally:
            with self._lock:
                self._pending.pop(run_id, None)


def _handler(service: _Onboarding) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def _send(self, status: int, body: bytes) -> None:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            with suppress(BrokenPipeError, ConnectionResetError):
                self.wfile.write(body)

        def _error(self, error: _RequestError) -> None:
            self._send(error.status, orjson.dumps({"message": str(error)}))

        def _check_host(self) -> None:
            if self.headers.get("Host") not in _HOSTS:
                raise _RequestError(403, "Use the local DriftGuard viewer.")

        def do_GET(self) -> None:
            try:
                self._check_host()
                match = _RUN_PATH.fullmatch(self.path)
                if not match:
                    raise _RequestError(404, "This onboarding endpoint is unavailable.")
                run_id = match[1]
                if match[2]:
                    self._send(200, service.result(run_id))
                else:
                    status = service.status(run_id)
                    self._send(200, status.model_dump_json(exclude_none=True).encode())
            except _RequestError as exc:
                self._error(exc)
            except OSError, ValidationError:
                self._error(_RequestError(503, "Could not read the customized run."))

        def _body(self) -> bytes:
            if self.headers.get("Origin") not in _ORIGINS:
                raise _RequestError(403, "Use the local DriftGuard viewer.")
            if self.headers.get_content_type() != "application/json":
                raise _RequestError(415, "Expected a JSON request.")
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= _MAX_REQUEST_BYTES:
                raise _RequestError(413, "The onboarding request is missing or too large.")
            self.connection.settimeout(5)
            return self.rfile.read(length)

        def do_POST(self) -> None:
            try:
                self._check_host()
                if self.path == f"{_PREFIX}/draft":
                    guidance = service.draft(_Draft.model_validate_json(self._body()))
                    self._send(200, orjson.dumps({"guidance": guidance.model_dump(by_alias=True)}))
                elif self.path == f"{_PREFIX}/runs":
                    status = service.enqueue(_Approval.model_validate_json(self._body()))
                    self._send(202, status.model_dump_json(exclude_none=True).encode())
                else:
                    self._error(_RequestError(404, "This onboarding endpoint is unavailable."))
            except _RequestError as exc:
                self._error(exc)
            except ValueError:
                self._error(
                    _RequestError(400, "Check the repository and guidance fields and try again.")
                )
            except OSError:
                self._error(_RequestError(503, "The local onboarding service is unavailable."))

        def log_message(self, format: str, *args: object) -> None:
            pass

    return Handler


def serve() -> None:
    with (
        _Onboarding(load_corpus(CORPUS), RESULTS) as service,
        ThreadingHTTPServer(("127.0.0.1", PORT), _handler(service)) as server,
    ):
        server.serve_forever()

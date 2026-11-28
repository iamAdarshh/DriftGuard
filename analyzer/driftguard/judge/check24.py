"""Run one structured Codex turn through a bounded CHECK24 Responses relay."""

import hmac
import os
import secrets
import shutil
import stat
import subprocess
import tempfile
from dataclasses import dataclass, field
from datetime import timedelta, timezone
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from threading import Thread
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, build_opener
from urllib.request import Request as HttpRequest

import orjson
from pydantic import BaseModel, ValidationError

from driftguard.judge.gateway import Completion, GatewayError, Request
from driftguard.judge.service import Judge
from driftguard.judge.store import JudgeStore, Pricing

_BASE = "https://llm.hackatum.check24.de/api/v1/proxy/openai/auto"
_MODEL = "gpt-6-luna"
# Models the CHECK24 relay serves; DRIFTGUARD_JUDGE_MODEL picks one, the default stays luna.
_MODELS = ("gpt-6-luna", "gpt-6-sol")
_TIMEOUT = 90
_MAX_BODY = 1_048_576


class _Count(BaseModel, strict=True):
    input_tokens: int


class _Usage(BaseModel, strict=True):
    input_tokens: int
    output_tokens: int


class _Response(BaseModel):
    usage: _Usage | None = None


class _Event(BaseModel):
    type: str
    response: _Response | None = None


class _CodexRequest(BaseModel, strict=True):
    model: str


class _NoRedirect(HTTPRedirectHandler):
    def redirect_request(  # type: ignore[override]
        self, req: HttpRequest, fp: object, code: int, msg: str, headers: object, newurl: str
    ) -> None:
        return None


@dataclass(frozen=True, slots=True)
class Check24Gateway:
    executable: str
    key: str = field(repr=False)
    model_id: str = _MODEL

    @property
    def identity(self) -> str:
        return f"{_BASE}:codex:guard.v1:high"

    @property
    def model(self) -> str:
        return self.model_id

    def _input(self, request: Request) -> dict[str, object]:
        return {
            "model": self.model,
            "input": request.evidence,
            "instructions": request.instructions,
            "reasoning": {"effort": "high"},
            "tools": [],
            "tool_choice": "none",
            "text": {
                "format": {
                    "type": "json_schema",
                    "name": "driftguard",
                    "strict": True,
                    "schema": request.output_schema,
                }
            },
        }

    def _post(self, path: str, body: dict[str, object]) -> bytes:
        # Use a fixed HTTPS destination. Never follow a redirect with the team key.
        request = HttpRequest(
            _BASE + path,
            data=orjson.dumps(body),
            headers={
                "Authorization": f"Bearer {self.key}",
                "Content-Type": "application/json",
                "Accept": "text/event-stream" if path == "/responses" else "application/json",
            },
        )
        try:
            with build_opener(_NoRedirect()).open(request, timeout=_TIMEOUT) as response:
                data = response.read(_MAX_BODY + 1)
                if not isinstance(data, bytes) or len(data) > _MAX_BODY:
                    raise GatewayError("CHECK24 response exceeded the size limit.")
                return data
        except (URLError, OSError) as exc:
            raise GatewayError("CHECK24 request failed.") from exc

    def count_input_tokens(self, request: Request) -> int:
        try:
            return _Count.model_validate_json(
                self._post("/responses/input_tokens", self._input(request))
            ).input_tokens
        except (GatewayError, ValidationError) as exc:
            raise GatewayError(
                "CHECK24 Responses token counting is unavailable.", dispatched=False
            ) from exc

    def complete(self, request: Request) -> Completion:
        payload = {
            **self._input(request),
            "max_output_tokens": request.max_output_tokens,
            "store": False,
            "stream": True,
            "truncation": "disabled",
        }
        relay_token = secrets.token_urlsafe(24)
        sent = False
        usage: _Usage | None = None
        completed = False

        class Relay(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                nonlocal sent, usage, completed
                if self.path != "/responses" or not hmac.compare_digest(
                    self.headers.get("Authorization", ""), f"Bearer {relay_token}"
                ):
                    self.send_error(403)
                    return
                if sent:
                    self.send_error(409)
                    return
                try:
                    length = int(self.headers.get("Content-Length", "0"))
                    if not 0 < length <= _MAX_BODY:
                        raise ValueError("invalid request size")
                    self.connection.settimeout(5)
                    raw = _CodexRequest.model_validate_json(self.rfile.read(length))
                    if raw.model != gateway.model:
                        raise ValueError("unexpected Codex request")
                except ValueError, OSError:
                    self.send_error(400)
                    return

                sent = True
                try:
                    # The client can ask for tools or extra context. Only the exact
                    # pre-counted payload above goes to the model.
                    stream = gateway._post("/responses", payload)
                    for line in stream.splitlines():
                        if line.startswith(b"data:") and line[5:].strip() != b"[DONE]":
                            event = _Event.model_validate_json(line[5:])
                            if (
                                event.type
                                in ("response.completed", "response.incomplete", "response.failed")
                                and event.response is not None
                            ):
                                usage = event.response.usage
                                completed = event.type == "response.completed"
                    self.send_response(200)
                    self.send_header("Content-Type", "text/event-stream")
                    self.send_header("Content-Length", str(len(stream)))
                    self.end_headers()
                    self.wfile.write(stream)
                except GatewayError, OSError, ValidationError:
                    self.send_error(502)

            def log_message(self, format: str, *args: object) -> None:
                pass

        gateway = self
        node = shutil.which("node")
        # The npm-distributed Codex launcher resolves Node through PATH.
        launcher_path = (
            os.pathsep.join((str(Path(node).parent), os.defpath)) if node else os.defpath
        )
        try:
            with tempfile.TemporaryDirectory(prefix="driftguard-codex-") as work:
                root = Path(work)
                output = root / "answer.json"
                output_schema = root / "schema.json"
                output_schema.write_bytes(orjson.dumps(request.output_schema))
                with HTTPServer(("127.0.0.1", 0), Relay) as relay:
                    runner = Thread(target=relay.serve_forever, daemon=True)
                    runner.start()
                    try:
                        result = subprocess.run(
                            [
                                self.executable,
                                "exec",
                                "--ephemeral",
                                "--ignore-user-config",
                                "--skip-git-repo-check",
                                "--sandbox",
                                "read-only",
                                "--disable",
                                "hooks",
                                "--disable",
                                "shell_tool",
                                "--model",
                                self.model,
                                "--output-schema",
                                str(output_schema),
                                "--output-last-message",
                                str(output),
                                "--cd",
                                work,
                                "-c",
                                'approval_policy="never"',
                                "-c",
                                'web_search="disabled"',
                                "-c",
                                'model_reasoning_effort="high"',
                                "-c",
                                'model_provider="driftguard"',
                                "-c",
                                'model_providers.driftguard.name="DriftGuard relay"',
                                "-c",
                                'model_providers.driftguard.env_key="DRIFTGUARD_RELAY_TOKEN"',
                                "-c",
                                "model_providers.driftguard.request_max_retries=0",
                                "-c",
                                "model_providers.driftguard.stream_max_retries=0",
                                "-c",
                                f'model_providers.driftguard.base_url="http://127.0.0.1:{relay.server_port}"',
                                "-",
                            ],
                            input=request.evidence.encode(),
                            stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL,
                            cwd=work,
                            env={
                                "PATH": launcher_path,
                                "DRIFTGUARD_RELAY_TOKEN": relay_token,
                            },
                            timeout=_TIMEOUT + 10,
                            check=False,
                        )
                    finally:
                        relay.shutdown()
                        runner.join()
                if result.returncode == 0 and completed and usage is not None and output.is_file():
                    return Completion(
                        output.read_text(encoding="utf-8"), usage.input_tokens, usage.output_tokens
                    )
        except OSError, ValueError, subprocess.SubprocessError:
            pass
        counters = (usage.input_tokens, usage.output_tokens) if usage is not None else None
        raise GatewayError(
            "Codex did not return a complete judgement.", usage=counters, dispatched=sent
        )


def load_judge(path: Path, dotenv: Path | None = None) -> Judge:
    """Load credentials without changing the user's Codex or shell configuration."""
    key = os.environ.get("LLM_API_KEY", "").strip()
    if not key and dotenv is not None and dotenv.exists():
        try:
            with dotenv.open(encoding="utf-8") as stream:
                info = os.fstat(stream.fileno())
                if (
                    not stat.S_ISREG(info.st_mode)
                    or info.st_uid != os.getuid()
                    or info.st_mode & 0o077
                ):
                    raise GatewayError("The local .env must be private. Set its mode to 0600.")
                key = next(
                    (
                        line.partition("=")[2].strip()
                        for line in stream
                        if line.partition("=")[0].strip() == "LLM_API_KEY"
                    ),
                    "",
                )
        except OSError, UnicodeError:
            raise GatewayError("The local .env could not be read.") from None
    if not key:
        private_key = Path.home() / ".config" / "driftguard" / "check24.key"
        try:
            with private_key.open(encoding="utf-8") as stream:
                info = os.fstat(stream.fileno())
                if (
                    not stat.S_ISREG(info.st_mode)
                    or stat.S_IMODE(info.st_mode) != 0o600
                    or info.st_uid != os.getuid()
                ):
                    raise GatewayError(
                        "The local CHECK24 key file must be owned by you and mode 0600."
                    )
                key = stream.read(1024).strip()
        except OSError, UnicodeError:
            raise GatewayError("Configure LLM_API_KEY in the local .env or shell.") from None
    if not key or not key.isascii() or not key.isprintable() or any(ch.isspace() for ch in key):
        raise GatewayError("The CHECK24 key is missing or invalid.")

    model = os.environ.get("DRIFTGUARD_JUDGE_MODEL", _MODEL).strip()
    if model not in _MODELS:
        raise GatewayError(f"DRIFTGUARD_JUDGE_MODEL must be one of {', '.join(_MODELS)}.")

    executable = shutil.which("codex")
    if executable is None:
        raise GatewayError("Codex CLI is required for live judging.")
    return Judge(
        Check24Gateway(executable, key, model),
        JudgeStore(path),
        Pricing(Decimal("0.12"), Decimal("0.59")),
        budget_zone=timezone(timedelta(hours=1)),
        currency="USD",
        max_output_tokens=2048,
    )

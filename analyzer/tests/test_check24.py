"""The CLI relay forwards exactly one bounded model request to the provider."""

import json
import os
import subprocess
from pathlib import Path
from typing import TYPE_CHECKING, cast
from urllib.error import HTTPError
from urllib.request import Request as HttpRequest
from urllib.request import urlopen

import orjson
import pytest

from driftguard.judge.check24 import Check24Gateway, load_judge
from driftguard.judge.gateway import GatewayError, Request

if TYPE_CHECKING:
    from collections.abc import Sequence


def test_cli_sees_relay_token_and_only_the_counted_body_is_forwarded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[tuple[str, dict[str, object]]] = []

    def upstream(_gateway: Check24Gateway, path: str, body: dict[str, object]) -> bytes:
        calls.append((path, body))
        if path == "/responses/input_tokens":
            return b'{"input_tokens":675}'
        return (
            b'data: {"type":"response.completed","response":{"usage":'
            b'{"input_tokens":675,"output_tokens":70}}}\n\n'
        )

    def cli(
        args: Sequence[str], *, input: bytes, env: dict[str, str], **_: object
    ) -> subprocess.CompletedProcess[bytes]:
        assert input == b'{"proof":"pinned evidence"}'
        assert env.get("LLM_API_KEY") is None
        relay = next(arg for arg in args if arg.startswith("model_providers.driftguard.base_url="))
        url = cast("str", json.loads(relay.split("=", 1)[1]))
        request = HttpRequest(
            url + "/responses",
            data=b'{"model":"gpt-6-luna","tools":[{"type":"web_search"}],"input":"extra context"}',
            headers={"Authorization": f"Bearer {env['DRIFTGUARD_RELAY_TOKEN']}"},
        )
        with urlopen(request, timeout=5) as response:
            assert b"response.completed" in response.read()
        with pytest.raises(HTTPError, match="409"):
            urlopen(request, timeout=5)
        output = Path(args[args.index("--output-last-message") + 1])
        output.write_text('{"answer":"Read the pinned use."}', encoding="utf-8")
        return subprocess.CompletedProcess(args, 0)

    monkeypatch.setattr(Check24Gateway, "_post", upstream)
    monkeypatch.setattr(subprocess, "run", cli)
    gateway = Check24Gateway("/fake/codex", "mock-team-key")
    request = Request(
        "Interpret the evidence.",
        '{"proof":"pinned evidence"}',
        2048,
        output_schema={"type": "object"},
    )
    assert gateway.count_input_tokens(request) == 675
    completion = gateway.complete(request)
    assert completion.input_tokens == 675 and completion.output_tokens == 70
    assert orjson.loads(completion.text)["answer"] == "Read the pinned use."
    assert [path for path, _ in calls] == ["/responses/input_tokens", "/responses"]
    preflight, generation = [body for _, body in calls]
    assert all(generation[field] == value for field, value in preflight.items())
    assert generation["reasoning"] == {"effort": "high"}
    assert generation["tools"] == [] and "temperature" not in generation
    assert generation["max_output_tokens"] == 2048


def test_token_counter_failure_has_a_safe_diagnostic(monkeypatch: pytest.MonkeyPatch) -> None:
    def upstream(_gateway: Check24Gateway, _path: str, _body: dict[str, object]) -> bytes:
        return b'{"not_a_count":1}'

    monkeypatch.setattr(Check24Gateway, "_post", upstream)
    with pytest.raises(GatewayError, match="token counting") as failure:
        Check24Gateway("/fake/codex", "mock-team-key").count_input_tokens(Request("", "{}", 2048))
    assert not failure.value.dispatched


def test_local_key_permissions_and_env_override(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)

    def which(_command: str) -> str:
        return "/fake/codex"

    monkeypatch.setattr("shutil.which", which)
    file = tmp_path / ".config" / "driftguard" / "check24.key"
    file.parent.mkdir(parents=True)
    file.write_text("mock-file-key", encoding="utf-8")
    os.chmod(file, 0o644)
    with pytest.raises(GatewayError, match="0600"):
        load_judge(tmp_path / "judge.sqlite")
    os.chmod(file, 0o600)
    local = load_judge(tmp_path / "judge.sqlite").gateway
    assert isinstance(local, Check24Gateway)
    assert local.key == "mock-file-key" and local.key not in repr(local)
    monkeypatch.setenv("LLM_API_KEY", "mock-env-key")
    override = load_judge(tmp_path / "judge.sqlite").gateway
    assert isinstance(override, Check24Gateway)
    assert override.key == "mock-env-key"


def test_local_dotenv_enables_usd_without_an_exchange_rate(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("LLM_API_KEY", raising=False)
    monkeypatch.delenv("DRIFTGUARD_USD_TO_EUR", raising=False)

    def codex(_name: str) -> str:
        return "/fake/codex"

    monkeypatch.setattr("shutil.which", codex)
    dotenv = tmp_path / ".env"
    dotenv.write_text("LLM_API_KEY=mock-key\n", encoding="utf-8")
    os.chmod(dotenv, 0o600)
    judge = load_judge(tmp_path / "judge.sqlite", dotenv=dotenv)
    entry = judge.entry("finding", 100, 25, 27, False)
    assert entry.cost_usd == 0.000027 and entry.cost_eur is None

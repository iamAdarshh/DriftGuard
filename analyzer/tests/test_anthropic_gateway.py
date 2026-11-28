"""The live gateway against a mock HTTP transport: request shape, usage, failures."""

import anthropic
import httpx2
import orjson
import pytest

from driftguard.judge.anthropic_gateway import MODEL, AnthropicGateway
from driftguard.judge.gateway import GatewayError, Request

BASE = "https://llm.example.invalid/proxy/anthropic"


def _gateway(reply: dict[str, object], seen: list[dict[str, object]]) -> AnthropicGateway:
    def handler(request: httpx2.Request) -> httpx2.Response:
        body = orjson.loads(request.content)
        seen.append(
            {"path": request.url.path, "version": request.headers["anthropic-version"], **body}
        )
        if request.url.path.endswith("/count_tokens"):
            return httpx2.Response(200, json={"input_tokens": 321})
        return httpx2.Response(200, json=reply)

    client = anthropic.Anthropic(
        api_key="test-key",
        base_url=BASE,
        max_retries=0,
        http_client=httpx2.Client(transport=httpx2.MockTransport(handler)),
    )
    return AnthropicGateway(client)


def _message(text: str, stop: str = "end_turn") -> dict[str, object]:
    return {
        "id": "msg_1",
        "type": "message",
        "role": "assistant",
        "model": MODEL,
        "content": [{"type": "text", "text": text}],
        "stop_reason": stop,
        "stop_sequence": None,
        "usage": {"input_tokens": 300, "output_tokens": 120},
    }


REQUEST = Request(instructions="Explain.", evidence='{"facts": []}', max_output_tokens=2048)


def test_request_shape_usage_and_fence_stripping() -> None:
    seen: list[dict[str, object]] = []
    gateway = _gateway(_message('```json\n{"ok": true}\n```'), seen)
    assert gateway.identity == "anthropic-messages:llm.example.invalid"
    assert gateway.count_input_tokens(REQUEST) == 321
    done = gateway.complete(REQUEST)
    assert (done.text, done.input_tokens, done.output_tokens) == ('{"ok": true}', 300, 120)
    sent = seen[-1]
    assert sent["path"] == "/proxy/anthropic/v1/messages"
    assert sent["model"] == MODEL
    assert sent["version"] == "2023-06-01"  # accepted by the proxy's Vertex route too
    assert sent["max_tokens"] == 2048  # thinking + reply never exceed the reservation
    assert sent["system"] == "Explain."
    assert sent["output_config"] == {"effort": "low"}
    assert "temperature" not in sent  # rejected by this model


@pytest.mark.parametrize("stop", ["max_tokens", "refusal"])
def test_incomplete_reply_is_a_gateway_error(stop: str) -> None:
    with pytest.raises(GatewayError):
        _gateway(_message("{", stop), []).complete(REQUEST)


def test_http_failure_is_a_gateway_error() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        del request
        return httpx2.Response(500, json={"type": "error", "error": {"type": "api_error"}})

    client = anthropic.Anthropic(
        api_key="k",
        base_url=BASE,
        max_retries=0,
        http_client=httpx2.Client(transport=httpx2.MockTransport(handler)),
    )
    with pytest.raises(GatewayError):
        AnthropicGateway(client).complete(REQUEST)

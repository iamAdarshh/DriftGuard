"""Live gateway: Claude through the CHECK24 hackathon proxy (Anthropic Messages API).

The proxy speaks the Anthropic API, so the official SDK talks to it unchanged:
`ANTHROPIC_BASE_URL` (the proxy) and `ANTHROPIC_API_KEY` come from the shell.
Only this module and `judge/` make LLM calls (non-negotiable 2).
"""

import re
from decimal import Decimal
from typing import TYPE_CHECKING
from urllib.parse import urlparse

import anthropic

from driftguard.judge.gateway import Completion, GatewayError, Request
from driftguard.judge.store import Pricing

if TYPE_CHECKING:
    from anthropic.types import MessageParam

MODEL = "claude-opus-5-5"
# Anthropic's list price in USD per million tokens, booked as euros. A euro is
# worth more than a dollar, so this over-states spend: the safe side for the
# €150/day cap. Replace with CHECK24's tariff once it is confirmed.
PRICING = Pricing(input_per_million=Decimal(4), output_per_million=Decimal(20))
# Thinking cannot be turned off on this model; low effort keeps it short, and
# `max_tokens` (thinking + reply) is the judge's output cap, so usage never
# exceeds the reservation.
EFFORT = "low"
# The proxy's `auto` route sends some requests to Vertex AI, which accepts only
# the long-standing API version; the SDK's newer default (2026-10-21) is then
# rejected with a 400. Pin the version both routes accept.
API_VERSION = "2023-06-01"

_FENCE = re.compile(r"^\s*```(?:json)?\s*(.*?)\s*```\s*$", re.DOTALL)


class AnthropicGateway:
    """`Gateway` for the Anthropic Messages API (CHECK24 proxy or direct)."""

    def __init__(self, client: anthropic.Anthropic | None = None, model: str = MODEL) -> None:
        self._client = (client or anthropic.Anthropic(max_retries=2, timeout=120.0)).with_options(
            default_headers={"anthropic-version": API_VERSION}
        )
        self._model = model

    @property
    def identity(self) -> str:
        """Provider and endpoint host, never the key."""
        host = urlparse(str(self._client.base_url)).netloc or "api.anthropic.com"
        return f"anthropic-messages:{host}"

    @property
    def model(self) -> str:
        return self._model

    def _messages(self, request: Request) -> list[MessageParam]:
        return [{"role": "user", "content": request.evidence}]

    def count_input_tokens(self, request: Request) -> int:
        """Exact count from the API's free counting endpoint, for this model."""
        try:
            counted = self._client.messages.count_tokens(
                model=self._model, system=request.instructions, messages=self._messages(request)
            )
        except anthropic.APIError as error:
            raise GatewayError(f"token count failed: {type(error).__name__}") from error
        return counted.input_tokens

    def complete(self, request: Request) -> Completion:
        try:
            response = self._client.messages.create(
                model=self._model,
                max_tokens=request.max_output_tokens,
                system=request.instructions,
                messages=self._messages(request),
                output_config={"effort": EFFORT},
            )
        except anthropic.APIError as error:
            raise GatewayError(f"request failed: {type(error).__name__}") from error
        if response.stop_reason != "end_turn":
            # refusal or max_tokens: no usable reply; the factual card stays
            raise GatewayError(f"no complete reply (stop reason {response.stop_reason})")
        text = "".join(block.text for block in response.content if block.type == "text")
        fenced = _FENCE.match(text)
        return Completion(
            text=fenced.group(1) if fenced else text.strip(),
            input_tokens=response.usage.input_tokens,
            output_tokens=response.usage.output_tokens,
        )

"""The gateway boundary. Implementations supply token counting and structured replies."""

from dataclasses import dataclass
from typing import Protocol


class GatewayError(RuntimeError):
    """A gateway request failed or returned an unusable envelope."""


@dataclass(frozen=True, slots=True)
class Request:
    instructions: str
    evidence: str
    max_output_tokens: int
    temperature: int = 0


@dataclass(frozen=True, slots=True)
class Completion:
    text: str
    input_tokens: int
    output_tokens: int


class Gateway(Protocol):
    @property
    def identity(self) -> str:
        """Stable, non-secret identifier for the provider and endpoint."""
        ...

    @property
    def model(self) -> str:
        """Pinned model identifier."""
        ...

    def count_input_tokens(self, request: Request) -> int:
        """Count or safely upper-bound all input tokens locally."""
        ...

    def complete(self, request: Request) -> Completion:
        """Make one request, enforce the output cap, and report usage or raise GatewayError."""
        ...

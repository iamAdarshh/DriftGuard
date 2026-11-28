"""The gateway boundary. Implementations supply token counting and structured replies."""

from dataclasses import dataclass
from typing import Protocol


class GatewayError(RuntimeError):
    """A gateway request failed or returned an unusable envelope."""

    def __init__(
        self, message: str, *, usage: tuple[int, int] | None = None, dispatched: bool = True
    ) -> None:
        super().__init__(message)
        self.usage = usage
        self.dispatched = dispatched


@dataclass(frozen=True, slots=True)
class Request:
    instructions: str
    evidence: str
    max_output_tokens: int
    temperature: int = 0
    output_schema: dict[str, object] | None = None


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
        """Count or safely upper-bound the full input before generation."""
        ...

    def complete(self, request: Request) -> Completion:
        """Make one request, enforce the output cap, and report usage or raise GatewayError."""
        ...

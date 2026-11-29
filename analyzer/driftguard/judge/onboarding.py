"""Draft review guidance for a pinned repository from bounded maintainer context."""

from typing import TYPE_CHECKING, Annotated, Self

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from driftguard.judge.gateway import GatewayError

if TYPE_CHECKING:
    from collections.abc import Sequence

    from driftguard.judge.service import Judge
    from driftguard.schema import LedgerEntry

MAX_CONTEXT_CHARS = 1_000
_MAX_MODULES = 24
_MAX_MODULE_CHARS = 80
_MAX_ITEMS = 4
_Note = Annotated[
    str, StringConstraints(strict=True, strip_whitespace=True, min_length=1, max_length=200)
]


class Guidance(BaseModel):
    """Maintainer-approved context for interpreting existing findings."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    domain_notes: tuple[_Note, ...] = Field(alias="domainNotes", max_length=_MAX_ITEMS)
    suggested_rules: tuple[_Note, ...] = Field(alias="suggestedRules", max_length=_MAX_ITEMS)
    review_focus: tuple[_Note, ...] = Field(alias="reviewFocus", max_length=_MAX_ITEMS)

    @model_validator(mode="after")
    def require_guidance(self) -> Self:
        if not (self.domain_notes or self.suggested_rules or self.review_focus):
            raise ValueError("Add at least one item of review guidance.")
        return self


def draft_guidance(
    judge: Judge, *, repo: str, sha: str, context: str, modules: Sequence[str]
) -> Guidance:
    """Generate at most one structured draft. The maintainer edits and approves it separately."""
    context = context.strip()
    if not 0 < len(context) <= MAX_CONTEXT_CHARS:
        raise ValueError(f"Enter between 1 and {MAX_CONTEXT_CHARS} characters of context.")
    inventory = sorted({name[:_MAX_MODULE_CHARS] for name in modules if name})[:_MAX_MODULES]
    request = judge.request(
        "onboarding.v1",
        {"repo": repo, "snapshot": sha, "context": context, "modules": inventory},
        Guidance.model_json_schema(),
    )
    ledger: list[LedgerEntry] = []
    try:
        draft = judge.dispatch(request, None, ledger, Guidance.model_validate_json)
    finally:
        judge.store.record_onboarding(repo, sha, ledger)
    if draft is None:
        raise GatewayError(
            "No AI draft was available. You can enter guidance manually and continue."
        )
    return draft

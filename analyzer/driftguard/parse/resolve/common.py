"""Shared by the language resolvers: stable ids, entity ids, coverage."""

import hashlib
from collections import Counter
from typing import TYPE_CHECKING

import msgspec

if TYPE_CHECKING:
    from collections.abc import Iterable

    from driftguard.model.types import ReferenceKind, ReferenceStatus, ResolvedRef


def reference_id(file: str, line: int, kind: ReferenceKind, target_text: str, source: str) -> str:
    """Stable id from what the reference *is*, not from run order."""
    digest = hashlib.sha1(f"{file}\0{line}\0{kind}\0{target_text}\0{source}".encode()).hexdigest()
    return f"r-{digest[:12]}"


def class_entity_id(key: str, path: str, duplicated: bool) -> str:
    """`class:<key>`; FQNs declared in several files get `@<path>` to stay unique."""
    return f"class:{key}@{path}" if duplicated else f"class:{key}"


class Coverage(msgspec.Struct, frozen=True, kw_only=True):
    """D1: ratio = resolved / (resolved + ambiguous + unresolved); external excluded."""

    resolved: int = 0
    ambiguous: int = 0
    unresolved: int = 0
    external: int = 0
    parse_error: int = 0

    @property
    def ratio(self) -> float | None:
        internal = self.resolved + self.ambiguous + self.unresolved
        return round(self.resolved / internal, 6) if internal else None


def coverage(refs: Iterable[ResolvedRef]) -> Coverage:
    counts: Counter[ReferenceStatus] = Counter(r.status for r in refs)
    return Coverage(
        resolved=counts["resolved"],
        ambiguous=counts["ambiguous"],
        unresolved=counts["unresolved"],
        external=counts["external"],
        parse_error=counts["parse_error"],
    )

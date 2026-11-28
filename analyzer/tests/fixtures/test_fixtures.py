"""Check source-backed dependencies in the clean-chain fixture."""

from collections import Counter
from pathlib import Path

import msgspec

from driftguard.parse.driver import parse_sources
from driftguard.parse.resolve.java import resolve_java

FIXTURE = Path(__file__).resolve().parents[3] / "fixtures" / "clean-chain"


class ExpectedReference(msgspec.Struct, frozen=True):
    kind: str
    line: int
    text: str


class ExpectedModuleEdge(msgspec.Struct, frozen=True):
    source_class: str
    target_class: str
    file: str
    references: tuple[ExpectedReference, ...]


class ExpectedChain(msgspec.Struct, frozen=True):
    module_edges: tuple[ExpectedModuleEdge, ...]


def test_clean_chain_resolves_exactly_the_expected_references() -> None:
    expected = msgspec.json.decode((FIXTURE / "expected.json").read_bytes(), type=ExpectedChain)
    sources = {
        path.relative_to(FIXTURE).as_posix(): path.read_bytes() for path in FIXTURE.rglob("*.java")
    }
    parsed = parse_sources(sources.items(), workers=1)
    resolved = resolve_java(parsed.files)

    assert all(file.parse_errors == 0 for file in parsed.files)
    assert Counter(
        (ref.source, ref.target, ref.file, ref.kind, ref.line)
        for ref in resolved
        if ref.status == "resolved"
    ) == Counter(
        (edge.source_class, edge.target_class, edge.file, ref.kind, ref.line)
        for edge in expected.module_edges
        for ref in edge.references
    )

    for edge in expected.module_edges:
        lines = sources[edge.file].decode("utf-8").splitlines()
        for ref in edge.references:
            assert lines[ref.line - 1].strip() == ref.text

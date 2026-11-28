from typing import TYPE_CHECKING

import msgspec
import pytest

from driftguard.parse import driver
from driftguard.parse.driver import parse_file, parse_sources

if TYPE_CHECKING:
    from pathlib import Path

JAVA = b"package p; @Service public class A { public A(B b) {} }"
TS = b"import { B } from './b';\nexport class C { m(): void {} }"


def _sources(n: int = 3) -> list[tuple[str, bytes]]:
    out = [(f"src/p/A{i}.java", JAVA.replace(b"class A", f"class A{i}".encode())) for i in range(n)]
    return [*out, ("web/c.ts", TS), ("README.md", b"# docs")]


def test_dispatch_by_extension() -> None:
    assert parse_file("A.java", JAVA).language == "java"
    assert parse_file("c.ts", TS).language == "typescript"
    assert parse_file("c.tsx", TS).language == "typescript"
    with pytest.raises(ValueError, match="no parser"):
        parse_file("README.md", b"")


def test_unsupported_files_skipped_and_output_sorted() -> None:
    result = parse_sources(reversed(_sources()), workers=1)
    assert [f.path for f in result.files] == [
        "src/p/A0.java",
        "src/p/A1.java",
        "src/p/A2.java",
        "web/c.ts",
    ]


def test_duplicate_paths_rejected() -> None:
    with pytest.raises(ValueError, match="duplicate"):
        parse_sources([("A.java", JAVA), ("A.java", JAVA)], workers=1)


def test_cache_hit_on_second_run(tmp_path: Path) -> None:
    first = parse_sources(_sources(), cache_dir=tmp_path, workers=1)
    second = parse_sources(_sources(), cache_dir=tmp_path, workers=1)
    assert (first.cache_hits, first.parsed) == (0, 4)
    assert (second.cache_hits, second.parsed) == (4, 0)
    assert second.files == first.files


def test_changed_content_or_path_misses_cache(tmp_path: Path) -> None:
    parse_sources([("A.java", JAVA)], cache_dir=tmp_path, workers=1)
    changed = parse_sources([("A.java", JAVA + b"\n// edit")], cache_dir=tmp_path, workers=1)
    moved = parse_sources([("q/A.java", JAVA)], cache_dir=tmp_path, workers=1)
    assert (changed.cache_hits, moved.cache_hits) == (0, 0)
    assert moved.files[0].path == "q/A.java"


def test_parser_revision_invalidates_cache(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    parse_sources([("A.java", JAVA)], cache_dir=tmp_path, workers=1)
    monkeypatch.setattr(driver, "PARSER_REVISION", driver.PARSER_REVISION + 1)
    assert parse_sources([("A.java", JAVA)], cache_dir=tmp_path, workers=1).cache_hits == 0


def test_corrupt_cache_entry_is_reparsed(tmp_path: Path) -> None:
    good = parse_sources([("A.java", JAVA)], cache_dir=tmp_path, workers=1).files
    for entry in tmp_path.rglob("*.msgpack"):
        entry.write_bytes(b"\xc1 not msgpack")
    again = parse_sources([("A.java", JAVA)], cache_dir=tmp_path, workers=1)
    assert (again.cache_hits, again.files) == (0, good)
    assert not list(tmp_path.rglob("*.tmp"))


def test_parallel_output_identical_to_serial() -> None:
    sources = _sources(n=600)  # above the in-process threshold
    serial = parse_sources(sources, workers=1)
    parallel = parse_sources(sources, workers=4)
    assert msgspec.msgpack.encode(parallel.files) == msgspec.msgpack.encode(serial.files)

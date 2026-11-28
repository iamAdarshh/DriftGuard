"""Parse many files: dispatch by extension, content-hash cache, parallel workers.

Input is `(path, bytes)` pairs rather than paths on disk, so the same driver
parses the working tree and historical snapshots read from git objects.
Output is sorted by path and independent of worker count and cache state.
"""

import hashlib
import os
from concurrent.futures import ProcessPoolExecutor
from importlib.metadata import version
from typing import TYPE_CHECKING

import msgspec

from driftguard.model.types import ParsedFile
from driftguard.parse import java, typescript
from driftguard.parse.java import parse_java
from driftguard.parse.typescript import parse_typescript
from driftguard.parse.vue import parse_vue

if TYPE_CHECKING:
    from collections.abc import Callable, Iterable, Sequence
    from pathlib import Path

# Bump whenever extraction logic changes: invalidates every cached parse.
PARSER_REVISION = 6

# Versioned branch-point rules per language (PLAN 3.2), published in the report.
BRANCH_RULES: dict[str, str] = {
    "java": java.BRANCH_RULES_VERSION,
    "typescript": typescript.BRANCH_RULES_VERSION,
}

_PARSERS: dict[str, Callable[[str, bytes], ParsedFile]] = {
    ".java": parse_java,
    ".ts": parse_typescript,
    ".tsx": parse_typescript,
    ".vue": parse_vue,  # <script> blocks only (D11)
}
SUPPORTED_SUFFIXES = tuple(sorted(_PARSERS))

# Below this many uncached files, parsing in-process beats spawning workers.
_PARALLEL_MIN_FILES = 256
_BATCH_SIZE = 256

_ENCODER = msgspec.msgpack.Encoder()
_DECODER = msgspec.msgpack.Decoder(ParsedFile)


class ParseResult(msgspec.Struct, frozen=True, kw_only=True):
    files: tuple[ParsedFile, ...]  # sorted by path
    cache_hits: int
    parsed: int


def is_supported(path: str) -> bool:
    return path.endswith(SUPPORTED_SUFFIXES)


def parse_file(path: str, source: bytes) -> ParsedFile:
    for suffix, parser in _PARSERS.items():
        if path.endswith(suffix):
            return parser(path, source)
    raise ValueError(f"no parser for {path!r}")


def parser_fingerprint() -> str:
    """Everything that can change a `ParsedFile` for the same input bytes."""
    packages = ("driftguard", "tree-sitter", "tree-sitter-java", "tree-sitter-typescript")
    rules = (f"{lang}={rules}" for lang, rules in sorted(BRANCH_RULES.items()))
    return ";".join([f"rev={PARSER_REVISION}", *rules, *(f"{p}={version(p)}" for p in packages)])


def parse_sources(
    sources: Iterable[tuple[str, bytes]],
    *,
    cache_dir: Path | None = None,
    workers: int | None = None,
) -> ParseResult:
    """Parse supported files. `workers=1` forces in-process parsing."""
    items = sorted((p, s) for p, s in sources if is_supported(p))
    paths = [p for p, _ in items]
    if len(set(paths)) != len(paths):
        raise ValueError("duplicate paths in parse input")

    fingerprint = parser_fingerprint().encode()
    keys = [_cache_key(fingerprint, path, source) for path, source in items]
    results: dict[str, ParsedFile] = {}
    todo: list[tuple[str, bytes, str]] = []
    for (path, source), key in zip(items, keys, strict=True):
        cached = _read_cache(cache_dir, key)
        if cached is not None and cached.path == path:
            results[path] = cached
        else:
            todo.append((path, source, key))
    hits = len(results)

    for (path, _, key), raw in zip(todo, _parse_encoded(todo, workers), strict=True):
        results[path] = _DECODER.decode(raw)
        _write_cache(cache_dir, key, raw)

    return ParseResult(
        files=tuple(results[p] for p in paths),
        cache_hits=hits,
        parsed=len(todo),
    )


# ------------------------------------------------------------------- workers


def _parse_encoded(todo: Sequence[tuple[str, bytes, str]], workers: int | None) -> list[bytes]:
    jobs = [(path, source) for path, source, _ in todo]
    max_workers = workers or os.process_cpu_count() or 1
    if max_workers <= 1 or len(jobs) < _PARALLEL_MIN_FILES:
        return _parse_batch(jobs)
    batches = [jobs[i : i + _BATCH_SIZE] for i in range(0, len(jobs), _BATCH_SIZE)]
    with ProcessPoolExecutor(max_workers=min(max_workers, len(batches))) as pool:
        # map() yields in submission order, so the output order is fixed.
        return [raw for batch in pool.map(_parse_batch, batches) for raw in batch]


def _parse_batch(jobs: Sequence[tuple[str, bytes]]) -> list[bytes]:
    return [_ENCODER.encode(parse_file(path, source)) for path, source in jobs]


# --------------------------------------------------------------------- cache


def _cache_key(fingerprint: bytes, path: str, source: bytes) -> str:
    h = hashlib.sha256(fingerprint)
    h.update(b"\0")
    h.update(path.encode())
    h.update(b"\0")
    h.update(source)
    return h.hexdigest()


def _cache_path(cache_dir: Path, key: str) -> Path:
    return cache_dir / key[:2] / f"{key}.msgpack"


def _read_cache(cache_dir: Path | None, key: str) -> ParsedFile | None:
    if cache_dir is None:
        return None
    try:
        return _DECODER.decode(_cache_path(cache_dir, key).read_bytes())
    except FileNotFoundError, msgspec.DecodeError, msgspec.ValidationError:
        return None  # missing or corrupt: re-parse


def _write_cache(cache_dir: Path | None, key: str, raw: bytes) -> None:
    if cache_dir is None:
        return
    target = _cache_path(cache_dir, key)
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(f".{os.getpid()}.tmp")
    tmp.write_bytes(raw)
    tmp.replace(target)  # atomic: concurrent runs never see a partial entry

"""Vue single-file components (D11): parse the `<script>` blocks as TypeScript.

Everything outside the script blocks (template, style, the tags themselves) is
blanked with spaces, keeping newlines, and the result goes through the TS
extractor. Line numbers therefore match the original `.vue` file exactly, and
`<script>` + `<script setup>` are handled in one pass. Lines of code count the
script blocks only (the part we analyse).
"""

import hashlib
import re
from typing import TYPE_CHECKING

import msgspec

from driftguard.parse.typescript import parse_typescript

if TYPE_CHECKING:
    from driftguard.model.types import ParsedFile

_SCRIPT = re.compile(rb"<script\b[^>]*>(.*?)</script\s*>", re.DOTALL | re.IGNORECASE)
_NOT_NEWLINE = re.compile(rb"[^\n]")


def script_only(source: bytes) -> bytes:
    """`source` with every byte outside `<script>` contents blanked (newlines kept)."""
    parts: list[bytes] = []
    pos = 0
    for match in _SCRIPT.finditer(source):
        parts.append(_NOT_NEWLINE.sub(b" ", source[pos : match.start(1)]))
        parts.append(source[match.start(1) : match.end(1)])
        pos = match.end(1)
    parts.append(_NOT_NEWLINE.sub(b" ", source[pos:]))
    return b"".join(parts)


def parse_vue(path: str, source: bytes) -> ParsedFile:
    parsed = parse_typescript(path, script_only(source))
    # The cache key and evidence refer to the real file bytes, not the masked view.
    return msgspec.structs.replace(parsed, content_hash=hashlib.sha256(source).hexdigest())

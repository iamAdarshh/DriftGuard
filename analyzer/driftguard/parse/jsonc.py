"""JSONC (JSON with comments and trailing commas), as used by tsconfig files.

A small stripper instead of a dependency (D1 allows either): `pyjson5` has no
wheel for Python 3.15. Comments and trailing commas are removed outside
strings, then orjson parses the rest.
"""

from typing import cast

import orjson

_BOM = b"\xef\xbb\xbf"

type Json = bool | int | float | str | list[Json] | dict[str, Json] | None


class JsoncError(ValueError):
    pass


def loads_jsonc(data: bytes) -> Json:
    try:
        return cast("Json", orjson.loads(data.removeprefix(_BOM)))  # plain JSON: common case
    except orjson.JSONDecodeError:
        pass
    try:
        return cast("Json", orjson.loads(strip_jsonc(data)))
    except orjson.JSONDecodeError as exc:
        raise JsoncError(str(exc)) from exc


def strip_jsonc(data: bytes) -> bytes:
    """Remove `//` and `/* */` comments and trailing commas outside strings."""
    src = data.removeprefix(_BOM)
    out = bytearray()
    i, n = 0, len(src)
    while i < n:
        c = src[i]
        if c == 0x22:  # '"': copy the whole string, honouring escapes
            j = i + 1
            while j < n and src[j] != 0x22:
                j += 2 if src[j] == 0x5C else 1  # backslash skips the next byte
            out += src[i : j + 1]
            i = j + 1
        elif src.startswith(b"//", i):
            nl = src.find(b"\n", i)
            i = n if nl == -1 else nl
        elif src.startswith(b"/*", i):
            end = src.find(b"*/", i + 2)
            if end == -1:
                raise JsoncError("unterminated block comment")
            i = end + 2
        elif c == 0x2C and _next_significant(src, i + 1) in (0x7D, 0x5D):  # ',' before } or ]
            i += 1
        else:
            out.append(c)
            i += 1
    return bytes(out)


def _next_significant(src: bytes, i: int) -> int | None:
    """Next byte that is not whitespace or inside a comment."""
    n = len(src)
    while i < n:
        if src[i] in b" \t\r\n":
            i += 1
        elif src.startswith(b"//", i):
            nl = src.find(b"\n", i)
            i = n if nl == -1 else nl
        elif src.startswith(b"/*", i):
            end = src.find(b"*/", i + 2)
            i = n if end == -1 else end + 2
        else:
            return src[i]
    return None

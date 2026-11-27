"""Environment smoke test: the analyzer runs on the pinned Python + native libraries.

Determinism across laptops depends on everyone using the same interpreter and
library versions (see analyzer/AGENTS.md and analyzer/requirements.txt).
"""

import sys
from importlib.metadata import version
from pathlib import Path

import orjson
import rustworkx as rx
import tree_sitter as ts
import tree_sitter_java as tsj
import tree_sitter_typescript as tsts

REQUIREMENTS = Path(__file__).resolve().parent.parent / "requirements.txt"


def _pinned() -> dict[str, str]:
    pins: dict[str, str] = {}
    for raw in REQUIREMENTS.read_text().splitlines():
        line = raw.split("#", 1)[0].strip()
        if "==" in line:
            name, ver = line.split("==", 1)
            pins[name.strip()] = ver.strip()
    return pins


def test_python_version() -> None:
    assert sys.version_info[:3] == (3, 15, 2)


def test_installed_versions_match_pins() -> None:
    pins = _pinned()
    assert pins, "requirements.txt has no pinned packages"
    mismatches = {
        name: (want, version(name)) for name, want in sorted(pins.items()) if version(name) != want
    }
    assert mismatches == {}


def test_tree_sitter_parses_java_and_typescript() -> None:
    java = ts.Parser(ts.Language(tsj.language()))
    assert java.parse(b"class A { void f() {} }").root_node.type == "program"
    typescript = ts.Parser(ts.Language(tsts.language_typescript()))
    assert typescript.parse(b"export class B {}").root_node.type == "program"


def test_rustworkx_finds_cycle() -> None:
    graph: rx.PyDiGraph[int, None] = rx.PyDiGraph()
    a = graph.add_node(1)
    b = graph.add_node(2)
    graph.add_edge(a, b, None)
    graph.add_edge(b, a, None)
    components = [sorted(c) for c in rx.strongly_connected_components(graph)]
    assert components == [[a, b]]


def test_orjson_sorts_keys() -> None:
    assert orjson.dumps({"b": 1, "a": 2}, option=orjson.OPT_SORT_KEYS) == b'{"a":2,"b":1}'

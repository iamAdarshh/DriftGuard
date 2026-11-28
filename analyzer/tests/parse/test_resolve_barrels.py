"""Barrel following (D1): names end at the file that declares them."""

from typing import TYPE_CHECKING

import pytest

from driftguard.parse.config import index_configs
from driftguard.parse.driver import parse_file
from driftguard.parse.resolve.typescript import MAX_BARREL_DEPTH, TsResolver

if TYPE_CHECKING:
    from driftguard.model.types import ResolvedRef

KIT = "kit"
REPO: dict[str, bytes] = {
    # two levels + a loop back to the entry
    f"{KIT}/index.ts": b"export * from './a';\nexport * from './loop';\n",
    f"{KIT}/a.ts": b"export { Thing } from './deep/thing';\n",
    f"{KIT}/deep/thing.ts": b"export class Thing {}\n",
    f"{KIT}/loop.ts": b"export * from './index';\n",
    # import-then-export, renamed re-export, namespace re-export, default re-export
    f"{KIT}/reexport-import.ts": b"import { Helper } from './helper';\nexport { Helper };\n",
    f"{KIT}/helper.ts": b"export class Helper {}\n",
    f"{KIT}/renamed.ts": b"export { Real as Alias } from './real';\n",
    f"{KIT}/real.ts": b"export class Real {}\n",
    f"{KIT}/ns.ts": b"export * as tools from './tools';\n",
    f"{KIT}/tools.ts": b"export const t = 1;\n",
    f"{KIT}/default.ts": b"export { default } from './comp';\n",
    f"{KIT}/comp.ts": b"export default class Comp {}\n",
    # conflicting stars, a star into an external package
    f"{KIT}/conflict.ts": b"export * from './x1';\nexport * from './x2';\n",
    f"{KIT}/x1.ts": b"export class Same {}\n",
    f"{KIT}/x2.ts": b"export class Same {}\n",
    f"{KIT}/external.ts": b"export * from 'lodash';\n",
    # Vue: `<script setup>` components export themselves by default (no `export default`)
    f"{KIT}/components.ts": b"export { default as KButton } from './button/index';\n",
    f"{KIT}/button/index.ts": b"import KButton from './Button.vue';\nexport default KButton;\n",
    f"{KIT}/button/Button.vue": b'<template/>\n<script setup lang="ts">\nconst a = 1;\n</script>\n',
    # a renamed hop inside a star search
    f"{KIT}/star-renamed.ts": b"export * from './renamed';\n",
    "app.ts": b"""import { Thing, Nothing } from './kit';
import { Helper } from './kit/reexport-import';
import { Alias } from './kit/renamed';
import { tools } from './kit/ns';
import Def from './kit/default';
import { Same } from './kit/conflict';
import { Missing } from './kit/external';
import { Alias as A2 } from './kit/star-renamed';
import { Deep } from './chain/b0';
import { KButton } from './kit/components';
import * as K from './kit';
let t: K.Thing;
""",
}
# a chain deeper than the limit: b0 -> b1 -> ... -> b7 (declares Deep)
for i in range(MAX_BARREL_DEPTH + 2):
    REPO[f"chain/b{i}.ts"] = f"export * from './b{i + 1}';\n".encode()
REPO[f"chain/b{MAX_BARREL_DEPTH + 2}.ts"] = b"export class Deep {}\n"


def _refs() -> dict[str, ResolvedRef]:
    files = [parse_file(p, s) for p, s in sorted(REPO.items())]
    refs = TsResolver(files, index_configs([])).resolve()
    return {r.target_text: r for r in refs if r.file == "app.ts"}


@pytest.mark.parametrize(
    ("text", "target", "chain"),
    [
        ("./kit#Thing", "kit/deep/thing.ts", ("kit/index.ts", "kit/a.ts")),
        ("./kit/reexport-import#Helper", "kit/helper.ts", ("kit/reexport-import.ts",)),
        ("./kit/renamed#Alias", "kit/real.ts", ("kit/renamed.ts",)),
        ("./kit/ns#tools", "kit/tools.ts", ("kit/ns.ts",)),
        ("./kit/default#default", "kit/comp.ts", ("kit/default.ts",)),
        ("./kit/star-renamed#Alias", "kit/real.ts", ("kit/star-renamed.ts", "kit/renamed.ts")),
        ("K.Thing", "kit/deep/thing.ts", ("kit/index.ts", "kit/a.ts")),  # namespace import use
        (
            "./kit/components#KButton",
            "kit/button/Button.vue",
            ("kit/components.ts", "kit/button/index.ts"),
        ),
    ],
)
def test_names_end_at_their_declaring_file(text: str, target: str, chain: tuple[str, ...]) -> None:
    ref = _refs()[text]
    assert (ref.status, ref.target) == ("resolved", f"class:{target}")
    assert ref.barrel_chain == chain
    assert not ref.via_barrel


def test_conflicting_star_exports_stay_ambiguous() -> None:
    ref = _refs()["./kit/conflict#Same"]
    assert (ref.status, ref.target) == ("ambiguous", None)
    assert ref.candidates == ("class:kit/x1.ts", "class:kit/x2.ts")


@pytest.mark.parametrize("text", ["./kit#Nothing", "./kit/external#Missing"])
def test_unfollowable_names_stop_at_the_barrel(text: str) -> None:
    ref = _refs()[text]
    assert ref.status == "resolved"
    assert ref.via_barrel  # D1 fallback: module arrow still right, class precision lost


def test_depth_limit_stops_with_fallback_flag() -> None:
    ref = _refs()["./chain/b0#Deep"]
    assert ref.via_barrel
    assert len(ref.barrel_chain) <= MAX_BARREL_DEPTH + 1
    assert ref.target != f"class:chain/b{MAX_BARREL_DEPTH + 2}.ts"


def test_loop_terminates_and_is_deterministic() -> None:
    assert _refs() == _refs()

import hashlib

from driftguard.parse.driver import is_supported, parse_file
from driftguard.parse.vue import script_only

COMPONENT = b"""<template>
  <div>import { Fake } from './not-code';</div>
</template>

<script lang="ts">
import { defineComponent } from 'vue';
export default defineComponent({ name: 'Foo' });
</script>

<script setup lang="ts">
import { useStore } from '@/stores/ui';
import Child from './Child.vue';
const store = useStore();
const label = (n: Item): string => (n.ok ? 'a' : 'b');
</script>

<style scoped>
.a { color: red; }
</style>
"""


def test_masking_keeps_line_numbers_and_drops_template() -> None:
    masked = script_only(COMPONENT)
    assert masked.count(b"\n") == COMPONENT.count(b"\n")
    assert len(masked) == len(COMPONENT)
    assert b"not-code" not in masked
    assert b"color" not in masked
    assert b"<script" not in masked


def test_vue_script_blocks_are_parsed_with_real_lines() -> None:
    pf = parse_file("packages/frontend/editor-ui/src/components/Foo.vue", COMPONENT)
    assert pf.language == "typescript"
    assert [(i.target, i.line) for i in pf.imports] == [
        ("vue", 6),
        ("@/stores/ui", 11),
        ("./Child.vue", 12),
    ]
    assert pf.types[0].name == "Foo"
    assert {r.target for r in pf.refs} == {"Item"}
    assert [(e.exported, e.local) for e in pf.exports] == [("default", "default")]
    assert pf.loc == 6  # script lines only (6-7, 11-14)
    assert pf.parse_errors == 0


def test_vue_without_script_and_cache_hash_of_real_bytes() -> None:
    pf = parse_file("Static.vue", b"<template><p>hi</p></template>\n")
    assert (pf.imports, pf.loc) == ((), 0)
    assert pf.content_hash == hashlib.sha256(b"<template><p>hi</p></template>\n").hexdigest()


def test_vue_is_a_supported_suffix() -> None:
    assert is_supported("src/App.vue")

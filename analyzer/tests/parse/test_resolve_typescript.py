"""TypeScript resolver core (D1 Must): paths, extends via packages, workspaces, dist -> src."""

from typing import TYPE_CHECKING

import msgspec
import pytest

from driftguard.parse.config import index_configs, is_config
from driftguard.parse.driver import parse_file
from driftguard.parse.resolve.common import coverage
from driftguard.parse.resolve.typescript import TsResolver, resolve_typescript

if TYPE_CHECKING:
    from driftguard.model.types import ResolvedRef

REPO: dict[str, bytes] = {
    # Artemis-style root config: aliases, one into a package's build output
    "tsconfig.json": b"""{
  // comments are fine (JSONC)
  "compilerOptions": {
    "baseUrl": ".",
    "paths": {
      "app/*": ["./src/app/*"],
      "@ui/lib": ["./packages/ui/dist"],
      "@n8n/rest*": ["packages/rest/src*"],
    },
  },
}""",
    "src/app/main.ts": b"""import { Db } from '@acme/db';
import { User } from '@acme/db/dist/entities/user';
import { Button } from '@ui/lib';
import { helper } from './util.js';
import type { Cfg } from 'app/config';
import { Gone } from 'app/missing';
import { Rest } from '@n8n/rest';
import _ from 'lodash';
import './styles.css';
import Comp from './Comp.vue';
import { Dup } from '@acme/dup';
import { Main } from './main';
const lazy = () => import('./lazy');
let d: Db;
let b: Button;
let p: Promise<Db>;
let u: Undeclared;
""",
    "src/app/util.ts": b"export const helper = 1;\n",
    "src/app/lazy.ts": b"export const lazy = 1;\n",
    "src/app/config/index.ts": b"export interface Cfg { a: number }\n",
    "src/app/Comp.vue": b"<template><p/></template>\n"
    b'<script setup lang="ts">\nconst a = 1;\n</script>\n',
    # @acme/db: main points at dist; tsconfig.build.json maps dist -> src
    "packages/db/package.json": b'{"name": "@acme/db", "main": "dist/index.js",'
    b' "types": "dist/index.d.ts"}',
    "packages/db/tsconfig.build.json": b'{"compilerOptions": {"rootDir": "src", "outDir": "dist"}}',
    "packages/db/src/index.ts": b"export class Db {}\n",
    "packages/db/src/entities/user.ts": b"export class User {}\n",
    # Angular library: ng-packagr entry file, a barrel
    "packages/ui/package.json": b'{"name": "@ui/lib"}',
    "packages/ui/ng-package.json": b'{"lib": {"entryFile": "src/public-api.ts"}}',
    "packages/ui/src/public-api.ts": b"export * from './button';\n",
    "packages/ui/src/button.ts": b"export class Button {}\n",
    "packages/rest/src/index.ts": b"export class Rest {}\n",
    # n8n-style: extends through a workspace package (array, one external)
    "packages/config/package.json": b'{"name": "@acme/tsconfig", "exports": {"./*": "./*"}}',
    "packages/config/tsconfig.frontend.json": b'{"compilerOptions": {"strict": true}}',
    "packages/editor/tsconfig.json": b"""{
  "extends": ["@tsconfig/node20/tsconfig.json", "@acme/tsconfig/tsconfig.frontend.json"],
  "compilerOptions": {"paths": {"@/*": ["./src/*"]}}
}""",
    "packages/editor/src/view.ts": b"import { Main } from '@/main';\n"
    b"import { Db } from '@acme/db';\n",
    "packages/editor/src/main.ts": b"export class Main {}\n",
    # two workspace packages with the same name: never pick one
    "packages/dup-a/package.json": b'{"name": "@acme/dup", "main": "src/index.ts"}',
    "packages/dup-a/src/index.ts": b"export class Dup {}\n",
    "packages/dup-b/package.json": b'{"name": "@acme/dup", "main": "src/index.ts"}',
    "packages/dup-b/src/index.ts": b"export class Dup {}\n",
    # n8n-workflow style: outDir/rootDir only in tsconfig.build.esm.json
    "packages/workflow/package.json": b'{"name": "n8n-workflow", "module": "dist/esm/index.js",'
    b' "exports": {".": {"types": "./dist/esm/index.d.ts"}}}',
    "packages/workflow/tsconfig.json": b'{"compilerOptions": {"rootDir": "."}}',
    "packages/workflow/tsconfig.build.esm.json": b'{"extends": ["./tsconfig.json"],'
    b' "compilerOptions": {"rootDir": "src", "outDir": "dist/esm"}}',
    "packages/workflow/src/index.ts": b"export class Workflow {}\n",
    # @n8n/utils style: `./*` -> `./dist/*.d.mts`, outDir without rootDir
    "packages/utils/package.json": b'{"name": "@acme/utils",'
    b' "exports": {"./*": {"types": "./dist/*.d.mts"}}}',
    "packages/utils/tsconfig.json": b'{"include": ["src/**/*.ts"], "compilerOptions":'
    b' {"outDir": "dist"}}',
    "packages/utils/scripts/gen.ts": b"export const gen = 1;\n",  # outside `include`
    "packages/utils/src/is-record.ts": b"export const isRecord = 1;\n",
    "packages/utils/src/errors/ensure-error.ts": b"export const ensureError = 1;\n",
    "src/app/uses-packages.ts": b"""import { Workflow } from 'n8n-workflow';
import { isRecord } from '@acme/utils/is-record';
import { ensureError } from '@acme/utils/errors/ensure-error';
import { useAlerts } from '@acme/shared';
""",
    # Keycloak ui-shared style: Vite bundles src/main.ts into one dist file
    "packages/shared/package.json": b'{"name": "@acme/shared", "main": "./dist/shared.js",'
    b' "exports": {".": {"types": "./dist/shared.d.ts"}}}',
    "packages/shared/vite.config.ts": b"export default defineConfig({ build: { lib: {"
    b' entry: path.resolve(__dirname, "src/main.ts") } } });\n',
    "packages/shared/src/main.ts": b"export * from './alerts';\n",
    "packages/shared/src/alerts.ts": b"export const useAlerts = 1;\n",
    "packages/broken/src/b.ts": b"import { X } from './nope';\nexport class B { f( { }\n",
}


def _resolver() -> TsResolver:
    sources = sorted(REPO.items())
    files = [parse_file(p, s) for p, s in sources if not is_config(p)]
    return TsResolver(files, index_configs([(p, s) for p, s in sources if is_config(p)]))


def _refs() -> list[ResolvedRef]:
    return _resolver().resolve()


def _from(path: str) -> dict[tuple[str, str], ResolvedRef]:
    """References of one file keyed by (kind, text); named imports also by specifier."""
    refs: dict[tuple[str, str], ResolvedRef] = {}
    for r in _refs():
        if r.file == path:
            refs[(r.kind, r.target_text)] = r
            if r.kind == "import" and "#" in r.target_text:
                refs.setdefault((r.kind, r.target_text.split("#", 1)[0]), r)
    return refs


MAIN = "src/app/main.ts"


@pytest.mark.parametrize(
    ("spec", "status", "target"),
    [
        ("@acme/db", "resolved", "packages/db/src/index.ts"),  # main dist -> src (rootDir/outDir)
        ("@acme/db/dist/entities/user", "resolved", "packages/db/src/entities/user.ts"),
        ("@ui/lib", "resolved", "packages/ui/src/button.ts"),  # paths -> dist -> entry -> barrel
        ("./util.js", "resolved", "src/app/util.ts"),  # ESM-style specifier
        ("app/config", "resolved", "src/app/config/index.ts"),  # paths + directory index
        ("app/missing", "unresolved", None),  # alias matched, no file: never guessed
        ("@n8n/rest", "resolved", "packages/rest/src/index.ts"),  # `pkg*` pattern, no slash
        ("lodash", "external", None),
        ("./Comp.vue", "resolved", "src/app/Comp.vue"),  # Vue components are targets (D11)
    ],
)
def test_module_resolution(spec: str, status: str, target: str | None) -> None:
    ref = _from(MAIN)[("import", spec)]
    assert ref.status == status
    assert ref.target == (f"class:{target}" if target else None)


def test_type_only_and_dynamic_imports() -> None:
    refs = _from(MAIN)
    assert refs[("import", "app/config")].type_only
    assert not refs[("import", "@acme/db")].type_only
    lazy = refs[("dynamic", "./lazy")]
    assert (lazy.status, lazy.target) == ("resolved", "class:src/app/lazy.ts")


def test_assets_and_self_imports_are_not_references() -> None:
    texts = {text for _, text in _from(MAIN)}
    assert "./styles.css" not in texts
    assert "./main" not in texts  # the file importing itself


def test_duplicate_workspace_package_names_stay_ambiguous() -> None:
    dup = _from(MAIN)[("import", "@acme/dup")]
    assert (dup.status, dup.target) == ("ambiguous", None)
    assert dup.candidates == (
        "class:packages/dup-a/src/index.ts",
        "class:packages/dup-b/src/index.ts",
    )


def test_type_uses_bind_through_imports_and_follow_barrels() -> None:
    refs = _from(MAIN)
    db = refs[("type_ref", "Db")]
    assert (db.status, db.target, db.via_barrel) == (
        "resolved",
        "class:packages/db/src/index.ts",
        False,
    )
    button = refs[("type_ref", "Button")]
    assert button.target == "class:packages/ui/src/button.ts"
    assert button.barrel_chain == ("packages/ui/src/public-api.ts",)
    assert not button.via_barrel
    # globals and undeclared names are not repo dependencies
    assert ("type_ref", "Promise") not in refs
    assert ("type_ref", "Undeclared") not in refs


@pytest.mark.parametrize(
    ("spec", "target"),
    [
        ("n8n-workflow", "packages/workflow/src/index.ts"),  # dist/esm -> src (build.esm config)
        ("@acme/utils/is-record", "packages/utils/src/is-record.ts"),  # rootDir = common root
        ("@acme/utils/errors/ensure-error", "packages/utils/src/errors/ensure-error.ts"),
        ("@acme/shared", "packages/shared/src/alerts.ts"),  # Vite lib entry, then its barrel
    ],
)
def test_build_output_maps_back_to_source(spec: str, target: str) -> None:
    ref = _from("src/app/uses-packages.ts")[("import", spec)]
    assert (ref.status, ref.target) == ("resolved", f"class:{target}")


def test_paths_from_tsconfig_extending_through_a_workspace_package() -> None:
    refs = _from("packages/editor/src/view.ts")
    assert refs[("import", "@/main")].target == "class:packages/editor/src/main.ts"
    assert refs[("import", "@acme/db")].target == "class:packages/db/src/index.ts"


def test_extends_resolution() -> None:
    configs = _resolver().tsconfigs
    assert configs.resolve_extends("@acme/tsconfig/tsconfig.frontend.json", "packages/editor") == (
        "packages/config/tsconfig.frontend.json"
    )
    assert configs.resolve_extends("@tsconfig/node20/tsconfig.json", "packages/editor") is None
    assert configs.nearest("packages/editor/src") == "packages/editor/tsconfig.json"
    assert configs.nearest("packages/db/src") == "tsconfig.json"


def test_unresolved_in_file_with_syntax_errors_is_parse_error() -> None:
    assert _from("packages/broken/src/b.ts")[("import", "./nope")].status == "parse_error"


def test_deterministic_ids_and_coverage() -> None:
    refs = _refs()
    ids = [r.id for r in refs]
    assert ids == sorted(set(ids))
    assert msgspec.msgpack.encode(_refs()) == msgspec.msgpack.encode(refs)
    cov = coverage(refs)
    assert cov.external == 1  # lodash
    assert cov.unresolved == 1  # app/missing
    assert cov.ambiguous == 1


def test_entry_point() -> None:
    sources = sorted(REPO.items())
    files = [parse_file(p, s) for p, s in sources if not is_config(p)]
    configs = index_configs([(p, s) for p, s in sources if is_config(p)])
    assert resolve_typescript(files, configs) == _refs()

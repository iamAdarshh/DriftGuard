import pytest

from driftguard.git.paths import PathFilter
from driftguard.parse.config import (
    config_kind,
    index_configs,
    parse_ng_package,
    parse_package_json,
    parse_pnpm_workspace,
    parse_proto,
    parse_tsconfig,
    parse_vite_config,
)
from driftguard.parse.jsonc import JsoncError, loads_jsonc, strip_jsonc


def test_jsonc_strips_comments_and_trailing_commas_outside_strings() -> None:
    src = b"""\xef\xbb\xbf{
  // line comment
  "url": "http://example.com/*not a comment*/", /* block */
  "path": "a//b",
  "escaped": "quote \\" // still string",
  "list": [1, 2, /* x */ 3,],
}"""
    assert loads_jsonc(src) == {
        "url": "http://example.com/*not a comment*/",
        "path": "a//b",
        "escaped": 'quote " // still string',
        "list": [1, 2, 3],
    }


def test_jsonc_trailing_comma_before_comment_and_brace() -> None:
    assert strip_jsonc(b'{"a": 1, // c\n}') == b'{"a": 1 \n}'


@pytest.mark.parametrize("bad", [b'{"a": 1 /* never closed', b"{nope}"])
def test_jsonc_errors(bad: bytes) -> None:
    with pytest.raises(JsoncError):
        loads_jsonc(bad)


def test_tsconfig_fields() -> None:
    src = b"""{
  // Artemis-style root config
  "extends": "./tsconfig.base.json",
  "compilerOptions": {
    "baseUrl": ".",
    "rootDir": "src",
    "outDir": "dist",
    "paths": {
      "app/*": ["./src/main/webapp/app/*"],
      "@tumaet/ui-angular": ["./packages/tum-aet-ui/dist"],
    },
  },
  "references": [{"path": "./packages/a"}, {"bad": 1}],
}"""
    cfg = parse_tsconfig("tsconfig.json", src)
    assert cfg.extends == ("./tsconfig.base.json",)
    assert (cfg.base_url, cfg.root_dir, cfg.out_dir) == (".", "src", "dist")
    assert [(a.pattern, a.targets) for a in cfg.paths] == [
        ("@tumaet/ui-angular", ("./packages/tum-aet-ui/dist",)),
        ("app/*", ("./src/main/webapp/app/*",)),
    ]
    assert cfg.references == ("./packages/a",)
    assert cfg.error is None


def test_tsconfig_extends_array_and_package_specifier() -> None:
    src = b'{"extends": ["@n8n/typescript-config/tsconfig.common.json", "./local.json"]}'
    cfg = parse_tsconfig("packages/cli/tsconfig.json", src)
    assert cfg.extends == ("@n8n/typescript-config/tsconfig.common.json", "./local.json")
    assert cfg.paths == ()


def test_malformed_config_is_recorded_not_fatal() -> None:
    assert parse_tsconfig("tsconfig.json", b"{oops").error is not None
    assert parse_package_json("package.json", b"[1]").error == "top level is not an object"
    assert parse_pnpm_workspace("pnpm-workspace.yaml", b"packages: [").error is not None


def test_package_json_exports_variants() -> None:
    src = b"""{
  "name": "@n8n/db",
  "main": "dist/index.js",
  "typings": "dist/index.d.ts",
  "exports": {
    ".": {"require": "./dist/index.js", "types": "./dist/index.d.ts"},
    "./utils": "./dist/utils.js",
    "./nested": {"node": {"import": "./dist/n.mjs"}},
    "./fallback": [{"browser": "./x.js"}, "./dist/f.js"],
    "./internal": null
  },
  "workspaces": {"packages": ["packages/*"]}
}"""
    pkg = parse_package_json("packages/@n8n/db/package.json", src)
    assert (pkg.name, pkg.main, pkg.types) == ("@n8n/db", "dist/index.js", "dist/index.d.ts")
    assert [(e.subpath, e.target) for e in pkg.exports] == [
        (".", "./dist/index.d.ts"),  # `types` preferred over `require`
        ("./fallback", "./dist/f.js"),
        ("./nested", "./dist/n.mjs"),
        ("./utils", "./dist/utils.js"),
    ]
    assert pkg.workspaces == ("packages/*",)


def test_package_json_exports_shorthands() -> None:
    plain = parse_package_json("package.json", b'{"exports": "./index.js"}')
    conditions = parse_package_json("package.json", b'{"exports": {"import": "./i.mjs"}}')
    assert [(e.subpath, e.target) for e in plain.exports] == [(".", "./index.js")]
    assert [(e.subpath, e.target) for e in conditions.exports] == [(".", "./i.mjs")]


def test_pnpm_workspace_and_ng_package() -> None:
    pnpm = parse_pnpm_workspace(
        "pnpm-workspace.yaml", b"packages:\n  - packages/*\n  - '!packages/quality'\n"
    )
    assert pnpm.packages == ("packages/*", "!packages/quality")
    ng = parse_ng_package(
        "packages/ui/ng-package.json", b'{"lib": {"entryFile": "src/public-api.ts"}}'
    )
    assert ng.entry_file == "src/public-api.ts"


def test_index_routes_by_basename_and_sorts() -> None:
    index = index_configs(
        [
            ("b/tsconfig.json", b"{}"),
            ("a/tsconfig.app.json", b"{}"),
            ("package.json", b'{"name": "root"}'),
            ("pnpm-workspace.yaml", b"packages: []\n"),
            ("README.md", b"# not a config"),
        ]
    )
    assert [t.path for t in index.tsconfigs] == ["a/tsconfig.app.json", "b/tsconfig.json"]
    assert [p.name for p in index.packages] == ["root"]
    assert len(index.pnpm_workspaces) == 1


@pytest.mark.parametrize(
    ("path", "kind"),
    [
        ("tsconfig.json", "tsconfig"),
        ("packages/cli/tsconfig.build.json", "tsconfig"),
        ("package.json", "package"),
        ("pnpm-workspace.yaml", "pnpm"),
        ("packages/ui/ng-package.json", "ng-package"),
        ("server/pom.xml", "manifest"),
        ("build.gradle", "manifest"),
        ("app/build.gradle.kts", "manifest"),
        ("js/libs/ui/vite.config.ts", "vite"),
        ("hadoop-common/src/main/proto/RpcHeader.proto", "proto"),
        ("src/app.ts", None),
        ("jsconfig.json", None),
    ],
)
def test_config_kind(path: str, kind: str | None) -> None:
    assert config_kind(path) == kind


def test_path_filter_selects_configs_and_honours_excludes() -> None:
    include = PathFilter()
    assert include.config("packages/cli/tsconfig.json")
    assert not include.config("node_modules/lib/package.json")
    assert not include.config("src/main/resources/templates/javascript/exercise/package.json")
    assert not include.config("src/app/a.ts")


@pytest.mark.parametrize(
    ("source", "entry"),
    [
        (
            b'build: { lib: { entry: path.resolve(__dirname, "src/main.ts"), formats: ["es"] } }',
            "src/main.ts",
        ),
        (b"build: {\n  lib: {\n    entry: './src/index.ts',\n  },\n}", "src/index.ts"),
        (b"build: { lib: { entry: entries } }", None),  # computed: never guessed
        (b"lib: { entry: 'a.ts' }, other: { lib: { entry: 'b.ts' } }", None),  # two libs
        (b"export default defineConfig({ plugins: [] })", None),  # an app, not a library
    ],
)
def test_vite_library_entry(source: bytes, entry: str | None) -> None:
    assert parse_vite_config("vite.config.ts", source).entry_file == entry


def test_proto_java_package() -> None:
    src = (
        b'syntax = "proto2";\n// option java_package = "commented.out";\n'
        b'option java_package = "org.apache.hadoop.ipc.protobuf";\n'
        b'option java_outer_classname = "X";\n'
    )
    assert parse_proto("a.proto", src).java_package == "org.apache.hadoop.ipc.protobuf"
    assert parse_proto("b.proto", b'syntax = "proto3";\n').java_package is None
    index = index_configs([("a.proto", src), ("b.proto", src.replace(b"ipc", b"fs"))])
    assert index.generated_java_packages == (
        "org.apache.hadoop.fs.protobuf",
        "org.apache.hadoop.ipc.protobuf",
    )

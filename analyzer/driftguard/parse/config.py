"""Pass-1 index of the build configuration the TypeScript resolver needs (D1).

Raw facts only, per file: tsconfig `extends` / `baseUrl` / `paths` / `rootDir` /
`outDir`, workspace package names with `exports` / `main` / `types`, pnpm and npm
workspace globs, and library entry files (ng-packagr `entryFile`, Vite
`build.lib.entry` when written as one literal path). Interpreting them (extends chains,
nearest tsconfig, dist -> src) is pass 2's job. Malformed files are recorded
with `error`, never fatal.
"""

import posixpath
import re
from typing import cast

import msgspec

from driftguard.parse.jsonc import Json, JsoncError, loads_jsonc

# Preferred `exports` conditions for resolving source, most specific first.
EXPORT_CONDITIONS: tuple[str, ...] = ("types", "import", "module", "default", "require", "node")

VITE_CONFIGS = frozenset({"vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs"})
_VITE_LIB = re.compile(rb"\blib\s*:\s*\{")
_VITE_ENTRY = re.compile(
    rb"\bentry\s*:\s*(?:path\.(?:resolve|join)\(\s*__dirname\s*,\s*)?([\"'])([^\"'\n]+)\1"
)
_PROTO_JAVA_PACKAGE = re.compile(rb'^\s*option\s+java_package\s*=\s*"([\w.]+)"\s*;', re.MULTILINE)
_VITE_LIB_WINDOW = 400  # bytes after `lib: {` searched for `entry:`


class _Struct(msgspec.Struct, frozen=True, kw_only=True):
    pass


class PathAlias(_Struct, frozen=True):
    pattern: str  # e.g. `app/*`, `@/*`, `@tumaet/ui-angular`
    targets: tuple[str, ...]  # as written, relative to baseUrl (or the tsconfig dir)


class TsConfig(_Struct, frozen=True):
    path: str
    extends: tuple[str, ...] = ()  # as written: relative path or package specifier
    base_url: str | None = None
    paths: tuple[PathAlias, ...] = ()  # sorted by pattern
    root_dir: str | None = None
    out_dir: str | None = None
    references: tuple[str, ...] = ()  # project references, as written
    include: tuple[str, ...] = ()  # as written (globs allowed)
    error: str | None = None


class PackageExport(_Struct, frozen=True):
    subpath: str  # "." or "./utils" or "./*"
    target: str  # chosen by EXPORT_CONDITIONS


class PackageJson(_Struct, frozen=True):
    path: str
    name: str | None = None
    main: str | None = None
    module: str | None = None
    types: str | None = None  # `types` or `typings`
    exports: tuple[PackageExport, ...] = ()  # sorted by subpath
    workspaces: tuple[str, ...] = ()  # npm / yarn workspace globs
    error: str | None = None


class PnpmWorkspace(_Struct, frozen=True):
    path: str
    packages: tuple[str, ...] = ()  # globs as written, `!` negations included
    error: str | None = None


class NgPackage(_Struct, frozen=True):
    path: str
    entry_file: str | None = None  # `lib.entryFile`, relative to the file's directory
    error: str | None = None


class ViteLib(_Struct, frozen=True):
    path: str
    entry_file: str | None = None  # `build.lib.entry`, relative to the file's directory


class ProtoFile(_Struct, frozen=True):
    path: str
    java_package: str | None = None  # `option java_package`: generated at build time


class ConfigIndex(_Struct, frozen=True):
    tsconfigs: tuple[TsConfig, ...] = ()  # each sorted by path
    packages: tuple[PackageJson, ...] = ()
    pnpm_workspaces: tuple[PnpmWorkspace, ...] = ()
    ng_packages: tuple[NgPackage, ...] = ()
    vite_libs: tuple[ViteLib, ...] = ()
    manifests: tuple[str, ...] = ()  # Maven / Gradle build files (module boundaries only)
    protos: tuple[ProtoFile, ...] = ()

    @property
    def generated_java_packages(self) -> tuple[str, ...]:
        return tuple(sorted({p.java_package for p in self.protos if p.java_package}))


def config_kind(path: str) -> str | None:
    """Which config file this is, by basename; None if not a config file."""
    name = posixpath.basename(path)
    if name.startswith("tsconfig") and name.endswith(".json"):
        return "tsconfig"
    if name in VITE_CONFIGS:
        return "vite"
    if name.endswith(".proto"):
        return "proto"
    return {
        "package.json": "package",
        "pnpm-workspace.yaml": "pnpm",
        "ng-package.json": "ng-package",
        "pom.xml": "manifest",
        "build.gradle": "manifest",
        "build.gradle.kts": "manifest",
    }.get(name)


def is_config(path: str) -> bool:
    return config_kind(path) is not None


def index_configs(sources: list[tuple[str, bytes]]) -> ConfigIndex:
    tsconfigs: list[TsConfig] = []
    packages: list[PackageJson] = []
    pnpm: list[PnpmWorkspace] = []
    ng: list[NgPackage] = []
    vite: list[ViteLib] = []
    manifests: list[str] = []
    protos: list[ProtoFile] = []
    for path, data in sorted(sources):
        match config_kind(path):
            case "tsconfig":
                tsconfigs.append(parse_tsconfig(path, data))
            case "package":
                packages.append(parse_package_json(path, data))
            case "pnpm":
                pnpm.append(parse_pnpm_workspace(path, data))
            case "ng-package":
                ng.append(parse_ng_package(path, data))
            case "vite":
                vite.append(parse_vite_config(path, data))
            case "manifest":
                manifests.append(path)
            case "proto":
                protos.append(parse_proto(path, data))
            case _:
                continue
    return ConfigIndex(
        tsconfigs=tuple(tsconfigs),
        packages=tuple(packages),
        pnpm_workspaces=tuple(pnpm),
        ng_packages=tuple(ng),
        vite_libs=tuple(vite),
        manifests=tuple(manifests),
        protos=tuple(protos),
    )


# -------------------------------------------------------------------- parsers


def _load_object(data: bytes) -> tuple[dict[str, Json], str | None]:
    try:
        value = loads_jsonc(data)
    except JsoncError as exc:
        return {}, f"invalid JSON: {exc}"
    if not isinstance(value, dict):
        return {}, "top level is not an object"
    return value, None


def _str(value: Json) -> str | None:
    return value if isinstance(value, str) else None


def _str_list(value: Json) -> tuple[str, ...]:
    if isinstance(value, str):
        return (value,)
    if isinstance(value, list):
        return tuple(v for v in value if isinstance(v, str))
    return ()


def parse_tsconfig(path: str, data: bytes) -> TsConfig:
    obj, error = _load_object(data)
    if error is not None:
        return TsConfig(path=path, error=error)
    options = obj.get("compilerOptions")
    opts: dict[str, Json] = options if isinstance(options, dict) else {}
    raw_paths = opts.get("paths")
    aliases: list[PathAlias] = []
    if isinstance(raw_paths, dict):
        for pattern, targets in raw_paths.items():
            aliases.append(PathAlias(pattern=pattern, targets=_str_list(targets)))
    refs = obj.get("references")
    references = tuple(
        ref_path
        for r in (refs if isinstance(refs, list) else [])
        if isinstance(r, dict) and isinstance(ref_path := r.get("path"), str)
    )
    return TsConfig(
        path=path,
        extends=_str_list(obj.get("extends")),
        base_url=_str(opts.get("baseUrl")),
        paths=tuple(sorted(aliases, key=lambda a: a.pattern)),
        root_dir=_str(opts.get("rootDir")),
        out_dir=_str(opts.get("outDir")),
        references=references,
        include=_str_list(obj.get("include")),
    )


def parse_package_json(path: str, data: bytes) -> PackageJson:
    obj, error = _load_object(data)
    if error is not None:
        return PackageJson(path=path, error=error)
    workspaces = obj.get("workspaces")
    if isinstance(workspaces, dict):  # yarn: {"packages": [...]}
        workspaces = workspaces.get("packages")
    return PackageJson(
        path=path,
        name=_str(obj.get("name")),
        main=_str(obj.get("main")),
        module=_str(obj.get("module")),
        types=_str(obj.get("types")) or _str(obj.get("typings")),
        exports=_exports(obj.get("exports")),
        workspaces=_str_list(workspaces),
    )


def _exports(value: Json) -> tuple[PackageExport, ...]:
    """Normalise `exports` (string | conditions | subpath map) to subpath -> target."""
    if value is None:
        return ()
    entries: dict[str, Json]
    if isinstance(value, dict) and any(k.startswith(".") for k in value):
        entries = {k: v for k, v in value.items() if k.startswith(".")}
    else:
        entries = {".": value}
    result: list[PackageExport] = []
    for subpath, target in entries.items():
        chosen = _pick_condition(target)
        if chosen is not None:
            result.append(PackageExport(subpath=subpath, target=chosen))
    return tuple(sorted(result, key=lambda e: e.subpath))


def _pick_condition(value: Json) -> str | None:
    if isinstance(value, str):
        return value
    if isinstance(value, list):  # fallback array: first usable entry
        for item in value:
            if (chosen := _pick_condition(item)) is not None:
                return chosen
        return None
    if isinstance(value, dict):
        for condition in EXPORT_CONDITIONS:
            if condition in value and (chosen := _pick_condition(value[condition])) is not None:
                return chosen
    return None


def parse_pnpm_workspace(path: str, data: bytes) -> PnpmWorkspace:
    try:
        obj = cast("Json", msgspec.yaml.decode(data))
    except msgspec.DecodeError as exc:
        return PnpmWorkspace(path=path, error=f"invalid YAML: {exc}")
    packages = obj.get("packages") if isinstance(obj, dict) else None
    return PnpmWorkspace(path=path, packages=_str_list(packages))


def parse_ng_package(path: str, data: bytes) -> NgPackage:
    obj, error = _load_object(data)
    if error is not None:
        return NgPackage(path=path, error=error)
    lib = obj.get("lib")
    entry = lib.get("entryFile") if isinstance(lib, dict) else None
    return NgPackage(path=path, entry_file=_str(entry))


def parse_vite_config(path: str, data: bytes) -> ViteLib:
    """The library entry only when unambiguous: one `lib: {` with a literal `entry`."""
    libs = list(_VITE_LIB.finditer(data))
    if len(libs) != 1:
        return ViteLib(path=path)
    start = libs[0].end()
    entry = _VITE_ENTRY.search(data, start, start + _VITE_LIB_WINDOW)
    if entry is None:
        return ViteLib(path=path)
    return ViteLib(path=path, entry_file=entry.group(2).decode().removeprefix("./"))


def parse_proto(path: str, data: bytes) -> ProtoFile:
    match = _PROTO_JAVA_PACKAGE.search(data)
    return ProtoFile(path=path, java_package=match.group(1).decode() if match else None)

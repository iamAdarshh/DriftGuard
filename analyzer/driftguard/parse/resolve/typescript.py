"""TypeScript resolver core (D1 Must): module specifiers -> files -> `ResolvedRef`s.

Order per specifier: asset (skipped: not a code dependency) -> relative ->
tsconfig `paths` (exact before wildcard, longest prefix, targets in order) ->
`baseUrl` -> workspace package -> external. An alias or package that matches
but cannot be mapped to a file is `unresolved`, never guessed.

Package entries: ng-packagr entry, `exports`, `module`, `types`, `main`, `index`;
build output (`outDir`) maps back to `rootDir` from the package's own tsconfig.
A `paths` target inside a package's output folder (`dist`, `build`, ...) maps to
that package's entry (Artemis `@tumaet/ui-angular` -> `packages/tum-aet-ui/dist`).

References: one per import statement, plus each in-code type use bound through
the file's imports. Barrels are not followed yet: a use whose name the target
file does not declare itself is flagged `via_barrel` (D1 fallback).
"""

import posixpath
from typing import TYPE_CHECKING

from driftguard.git.paths import OUTPUT_DIRS
from driftguard.model.types import ResolvedRef
from driftguard.parse.resolve.common import reference_id
from driftguard.parse.resolve.tsconfig import PathRule, TsConfigs, Workspace, join

if TYPE_CHECKING:
    from collections.abc import Sequence

    from driftguard.model.types import (
        Import,
        ImportedName,
        ParsedFile,
        ReferenceKind,
        ReferenceStatus,
        Usage,
    )
    from driftguard.parse.config import ConfigIndex, PackageJson

SOURCE_EXTENSIONS: tuple[str, ...] = (".ts", ".tsx", ".d.ts")
DECLARATION_EXTENSIONS: tuple[str, ...] = (".d.ts", ".d.mts", ".d.cts")
JS_EXTENSIONS: tuple[str, ...] = (".js", ".mjs", ".cjs", ".jsx")
ASSET_EXTENSIONS: frozenset[str] = frozenset(
    {
        ".avif",
        ".bmp",
        ".css",
        ".csv",
        ".eot",
        ".gif",
        ".gql",
        ".graphql",
        ".htm",
        ".html",
        ".ico",
        ".jpeg",
        ".jpg",
        ".json",
        ".less",
        ".md",
        ".mp3",
        ".mp4",
        ".otf",
        ".pdf",
        ".png",
        ".sass",
        ".scss",
        ".styl",
        ".svg",
        ".ttf",
        ".txt",
        ".wasm",
        ".wav",
        ".webm",
        ".webp",
        ".woff",
        ".woff2",
        ".xml",
        ".xsd",
        ".yaml",
        ".yml",
    }
)


class _Module:
    __slots__ = ("candidates", "path", "status")
    status: ReferenceStatus
    path: str | None
    candidates: tuple[str, ...]

    def __init__(
        self, status: ReferenceStatus, path: str | None = None, candidates: tuple[str, ...] = ()
    ) -> None:
        self.status = status
        self.path = path
        self.candidates = candidates


_EXTERNAL = _Module("external")
_UNRESOLVED = _Module("unresolved")


def entity_id(path: str) -> str:
    return f"class:{path}"


class TsResolver:
    def __init__(self, files: Sequence[ParsedFile], configs: ConfigIndex) -> None:
        self.files = sorted((f for f in files if f.language == "typescript"), key=lambda f: f.path)
        self.by_path = {f.path: f for f in self.files}
        self.workspace = Workspace(configs)
        self.tsconfigs = TsConfigs(configs, self.workspace)
        self._memo: dict[tuple[str, str], _Module | None] = {}
        self._configs_in: dict[str, list[str]] = {}
        for config_path in sorted(self.tsconfigs.by_path):
            self._configs_in.setdefault(posixpath.dirname(config_path), []).append(config_path)
        self._roots: dict[str, str | None] = {}

    # ----------------------------------------------------------- modules

    def resolve_module(self, specifier: str, from_file: str) -> _Module | None:
        """None for asset imports (styles, images, JSON): not code dependencies."""
        directory = posixpath.dirname(from_file)
        key = (directory, specifier)
        if key not in self._memo:
            self._memo[key] = self._resolve_module(specifier, directory)
        return self._memo[key]

    def _resolve_module(self, spec: str, directory: str) -> _Module | None:
        if posixpath.splitext(spec.split("?", 1)[0])[1].lower() in ASSET_EXTENSIONS:
            return None
        if spec.startswith((".", "/")):
            hit = self.file_for(join(directory, spec))
            return _Module("resolved", hit) if hit else _UNRESOLVED
        config = self.tsconfigs.for_directory(directory)
        alias_matched = False
        for rule, captured in _matching_rules(config.paths, spec):
            alias_matched = True
            for target in rule.targets:
                if hit := self._path_target(join(rule.base, target.replace("*", captured))):
                    return _Module("resolved", hit)
        if config.base_url is not None and (hit := self.file_for(join(config.base_url, spec))):
            return _Module("resolved", hit)
        if found := self.workspace.match(spec):
            return self._package(*found)
        return _UNRESOLVED if alias_matched else _EXTERNAL

    def _path_target(self, path: str) -> str | None:
        if hit := self.file_for(path):
            return hit
        inside = self.workspace.containing(path)
        if inside is None:
            return None
        pkg, rel = inside
        head, _, rest = rel.partition("/")
        if head in OUTPUT_DIRS:  # e.g. `packages/tum-aet-ui/dist[/x]` -> package entry
            return self._package_file(pkg, rest)
        return None

    def _package(self, packages: list[PackageJson], subpath: str) -> _Module:
        hits = sorted({h for p in packages if (h := self._package_file(p, subpath))})
        if len(hits) == 1:
            return _Module("resolved", hits[0])
        if len(hits) > 1:
            return _Module("ambiguous", candidates=tuple(hits))
        return _UNRESOLVED  # a workspace package, but no source file for it

    def _package_file(self, pkg: PackageJson, subpath: str) -> str | None:
        pkg_dir = posixpath.dirname(pkg.path)
        for candidate in self._entry_candidates(pkg, pkg_dir, subpath):
            path = join(pkg_dir, candidate)
            if hit := self.file_for(path) or self.file_for(self._out_to_root(pkg_dir, path)):
                return hit
        return None

    def _entry_candidates(self, pkg: PackageJson, pkg_dir: str, subpath: str) -> list[str]:
        if subpath:
            wanted = f"./{subpath}"
            for export in pkg.exports:
                prefix, star, suffix = export.subpath.partition("*")
                if export.subpath == wanted:
                    return [export.target, subpath]
                if star and wanted.startswith(prefix) and wanted.endswith(suffix):
                    captured = wanted[len(prefix) : len(wanted) - len(suffix)]
                    return [export.target.replace("*", captured), subpath]
            return [subpath]
        ordered = [self.workspace.ng_entry.get(pkg_dir)]
        ordered += [e.target for e in pkg.exports if e.subpath == "."]
        ordered += [pkg.module, pkg.types, pkg.main, "index"]
        return [c for c in ordered if c]

    def _out_to_root(self, pkg_dir: str, path: str) -> str:
        """Map build output back to source with the package's own tsconfigs.

        Every `tsconfig*.json` in the package counts (`tsconfig.build.esm.json` ...),
        longest `outDir` first. Without `rootDir`, TypeScript uses the common root
        directory of the package's source files: so do we.
        """
        pairs: list[tuple[str, str]] = []
        for config_path in self._configs_in.get(pkg_dir, []):
            eff = self.tsconfigs.effective(config_path)
            root = eff.root_dir or self._common_root(pkg_dir)
            if eff.out_dir and root:
                pairs.append((eff.out_dir, root))
        for out_dir, root in sorted(set(pairs), key=lambda p: (-len(p[0]), p)):
            if path.startswith(f"{out_dir}/"):
                return join(root, path[len(out_dir) + 1 :])
        return path

    def _common_root(self, pkg_dir: str) -> str | None:
        if pkg_dir not in self._roots:
            dirs = [
                posixpath.dirname(p)
                for p in self.by_path
                if p.startswith(f"{pkg_dir}/") and not p.endswith(DECLARATION_EXTENSIONS)
            ]
            self._roots[pkg_dir] = posixpath.commonpath(dirs) if dirs else None
        return self._roots[pkg_dir]

    def file_for(self, base: str) -> str | None:
        """The analysed source file `base` refers to, TypeScript-style."""
        if base in self.by_path:
            return base
        stems = [base]
        for ext in DECLARATION_EXTENSIONS:
            if base.endswith(ext):
                stems.append(base[: -len(ext)])
        for ext in JS_EXTENSIONS:  # ESM-style `./x.js` imports name the emitted file
            if base.endswith(ext):
                stems.append(base[: -len(ext)])
        for stem in stems:
            for ext in SOURCE_EXTENSIONS:
                if f"{stem}{ext}" in self.by_path:
                    return f"{stem}{ext}"
        for ext in SOURCE_EXTENSIONS:
            if (index := f"{base}/index{ext}") in self.by_path:
                return index
        return None

    # -------------------------------------------------------- references

    def resolve(self) -> list[ResolvedRef]:
        out: list[ResolvedRef] = []
        for f in self.files:
            bindings: dict[str, tuple[Import, ImportedName]] = {}
            for imp in f.imports:
                for name in imp.names:
                    bindings.setdefault(name.local, (imp, name))
                type_only = imp.type_only or bool(imp.names and all(n.type_only for n in imp.names))
                self._emit(
                    out, f, imp.target, imp.kind, imp.line, imp.target, None, type_only, None
                )
            for ref in f.refs:
                head = ref.target.split(".", 1)[0]
                if head not in bindings:
                    continue  # a global / lib type (Promise, HTMLElement): not a repo dependency
                imp, name = bindings[head]
                self._emit(
                    out,
                    f,
                    ref.target,
                    "type_ref",
                    ref.line,
                    imp.target,
                    ref.usage,
                    imp.type_only or name.type_only,
                    name.imported if name.imported not in ("*", "default") else None,
                )
        return sorted(out, key=lambda r: r.id)

    def _emit(
        self,
        out: list[ResolvedRef],
        f: ParsedFile,
        text: str,
        kind: ReferenceKind,
        line: int,
        specifier: str,
        usage: Usage | None,
        type_only: bool,
        imported_name: str | None,
    ) -> None:
        module = self.resolve_module(specifier, f.path)
        if module is None:
            return
        source = entity_id(f.path)
        target = entity_id(module.path) if module.path else None
        if target == source:
            return
        status: ReferenceStatus = module.status
        if status == "unresolved" and f.parse_errors:
            status = "parse_error"
        out.append(
            ResolvedRef(
                id=reference_id(f.path, line, kind, text, source),
                source=source,
                target=target,
                target_text=text,
                kind=kind,
                status=status,
                file=f.path,
                line=line,
                usage=usage,
                type_only=type_only,
                candidates=tuple(entity_id(c) for c in module.candidates),
                via_barrel=bool(
                    module.path
                    and imported_name
                    and self._is_barrel_hop(module.path, imported_name)
                ),
            )
        )

    def _is_barrel_hop(self, path: str, name: str) -> bool:
        """The target re-exports `name` rather than declaring it (D1 fallback flag)."""
        target = self.by_path[path]
        if any(e.exported == name for e in target.exports):
            return False
        return any(i.kind == "reexport" for i in target.imports)


def _matching_rules(rules: tuple[PathRule, ...], spec: str) -> list[tuple[PathRule, str]]:
    """`paths` rules matching `spec`, best first: exact, then longest prefix."""
    scored: list[tuple[int, str, PathRule, str]] = []
    for rule in rules:
        prefix, star, suffix = rule.pattern.partition("*")
        if not star:
            if rule.pattern == spec:
                scored.append((10**6, rule.pattern, rule, ""))
        elif (
            spec.startswith(prefix)
            and spec.endswith(suffix)
            and len(spec) >= len(prefix) + len(suffix)
        ):
            scored.append(
                (len(prefix), rule.pattern, rule, spec[len(prefix) : len(spec) - len(suffix)])
            )
    scored.sort(key=lambda s: (-s[0], s[1]))
    return [(rule, captured) for _, _, rule, captured in scored]


def resolve_typescript(files: Sequence[ParsedFile], configs: ConfigIndex) -> list[ResolvedRef]:
    return TsResolver(files, configs).resolve()

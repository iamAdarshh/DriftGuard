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

import itertools
import posixpath
import re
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
MAX_BARREL_DEPTH = 5  # D1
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

_GLOB = re.compile(r"[*?\[{]")  # a path segment that is a glob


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
        self._roots: dict[tuple[str, tuple[str, ...]], str | None] = {}
        self._followed: dict[tuple[str, str], _Followed] = {}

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
        ordered = [self.workspace.lib_entry.get(pkg_dir)]
        ordered += [e.target for e in pkg.exports if e.subpath == "."]
        ordered += [pkg.module, pkg.types, pkg.main, "index"]
        return [c for c in ordered if c]

    def _out_to_root(self, pkg_dir: str, path: str) -> str:
        """Map build output back to source with the package's own tsconfigs.

        Every `tsconfig*.json` in the package counts (`tsconfig.build.esm.json` ...),
        longest `outDir` first. Without `rootDir`, TypeScript uses the common root
        directory of the files the config includes: so do we (the static prefix of
        each `include` entry; the whole package when the config has none).
        """
        pairs: list[tuple[str, str]] = []
        for config_path in self._configs_in.get(pkg_dir, []):
            eff = self.tsconfigs.effective(config_path)
            root = eff.root_dir or self._common_root(pkg_dir, self._included(config_path))
            if eff.out_dir and root:
                pairs.append((eff.out_dir, root))
        for out_dir, root in sorted(set(pairs), key=lambda p: (-len(p[0]), p)):
            if path.startswith(f"{out_dir}/"):
                return join(root, path[len(out_dir) + 1 :])
        return path

    def _included(self, config_path: str) -> tuple[str, ...]:
        """Directories a tsconfig's `include` covers: each entry's static prefix."""
        config = self.tsconfigs.by_path.get(config_path)
        here = posixpath.dirname(config_path)
        prefixes: set[str] = set()
        for entry in config.include if config else ():
            static = itertools.takewhile(lambda part: not _GLOB.search(part), entry.split("/"))
            prefixes.add(join(here, *static))
        return tuple(sorted(prefixes))

    def _common_root(self, pkg_dir: str, included: tuple[str, ...] = ()) -> str | None:
        key = (pkg_dir, included)
        if key not in self._roots:
            scope = included or (pkg_dir,)
            dirs = [
                posixpath.dirname(p)
                for p in self.by_path
                if not p.endswith(DECLARATION_EXTENSIONS)
                and any(p.startswith(f"{d}/") for d in scope)
            ]
            self._roots[key] = posixpath.commonpath(dirs) if dirs else None
        return self._roots[key]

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

    # ------------------------------------------------------------ barrels

    def follow(self, path: str, name: str) -> _Followed:
        """The file that declares `name` as exported by `path`, through barrels (D1).

        Local declaration -> stop. `export {A as B} from` and `import {A}; export {A}`
        follow by name; `export * as ns from` names that module; `export *` is
        searched in every source (two different hits: ambiguous, as in TS).
        At most MAX_BARREL_DEPTH hops, loop-guarded. Results are memoised per
        top-level (path, name) only, so they never depend on the entry point.
        """
        key = (path, name)
        if key not in self._followed:
            self._followed[key] = self._follow(path, name, (), 0)
        return self._followed[key]

    def _follow(self, path: str, name: str, chain: tuple[str, ...], depth: int) -> _Followed:
        f = self.by_path[path]
        if path in chain or depth > MAX_BARREL_DEPTH:
            return _Followed("resolved", chain[-1] if chain else path, chain, stopped=True)
        if name == "default" and path.endswith(".vue"):
            return _Followed("resolved", path, chain, found=True)  # SFCs export themselves
        local = next((e.local for e in f.exports if e.exported == name), None)
        if local is not None:
            bound = _binding(f, local)
            if bound is None:
                return _Followed("resolved", path, chain, found=True)  # declared here
            imp, imported = bound
            return self._hop(path, imp, imported.imported, chain, depth)
        for imp in f.imports:
            if imp.kind != "reexport":
                continue
            for n in imp.names:
                if n.local != name:
                    continue
                if n.imported == "*":  # export * as ns from '...'
                    module = self.resolve_module(imp.target, path)
                    if module is not None and module.path:
                        return _Followed("resolved", module.path, (*chain, path), found=True)
                    return _Followed("resolved", path, chain, stopped=True)
                return self._hop(path, imp, n.imported, chain, depth)
        hits: dict[str, _Followed] = {}
        stopped = False
        for imp in f.imports:
            if imp.kind == "reexport" and imp.is_wildcard:
                module = self.resolve_module(imp.target, path)
                if module is None or not module.path:
                    stopped = True  # `export * from 'some-external-package'`
                    continue
                result = self._follow(module.path, name, (*chain, path), depth + 1)
                if result.found:
                    hits.setdefault(result.path or "|".join(result.candidates), result)
                elif result.stopped:
                    stopped = True
        if len(hits) == 1:
            return next(iter(hits.values()))
        if len(hits) > 1:
            paths = sorted(
                {p for r in hits.values() for p in ((r.path,) if r.path else r.candidates)}
            )
            return _Followed("ambiguous", None, (*chain, path), candidates=tuple(paths), found=True)
        has_reexports = any(i.kind == "reexport" for i in f.imports)
        return _Followed("resolved", path, chain, stopped=has_reexports or stopped)

    def _hop(
        self, path: str, imp: Import, name: str, chain: tuple[str, ...], depth: int
    ) -> _Followed:
        module = self.resolve_module(imp.target, path)
        if module is None or not module.path:
            return _Followed("resolved", path, chain, stopped=True)
        return self._follow(module.path, name, (*chain, path), depth + 1)

    # -------------------------------------------------------- references

    def resolve(self) -> list[ResolvedRef]:
        out: list[ResolvedRef] = []
        for f in self.files:
            bindings: dict[str, tuple[Import, ImportedName]] = {}
            for imp in f.imports:
                for name in imp.names:
                    bindings.setdefault(name.local, (imp, name))
                named = [n for n in imp.names if n.imported != "*"]
                if imp.kind == "import" and named:
                    for n in named:  # one reference per imported name (barrels followed)
                        self._emit(
                            out,
                            f,
                            _Use(f"{imp.target}#{n.imported}", "import", imp.line, None),
                            imp,
                            imp.type_only or n.type_only,
                            n.imported,
                        )
                else:  # side effect, namespace, re-export or dynamic: the module itself
                    type_only = imp.type_only or bool(
                        imp.names and all(n.type_only for n in imp.names)
                    )
                    self._emit(
                        out, f, _Use(imp.target, imp.kind, imp.line, None), imp, type_only, None
                    )
            for ref in f.refs:
                head, _, rest = ref.target.partition(".")
                if head not in bindings:
                    continue  # a global / lib type (Promise, HTMLElement): not a repo dependency
                imp, name = bindings[head]
                member = name.imported if name.imported != "*" else (rest.split(".")[0] or None)
                self._emit(
                    out,
                    f,
                    _Use(ref.target, "type_ref", ref.line, ref.usage),
                    imp,
                    imp.type_only or name.type_only,
                    member,
                )
        return sorted(out, key=lambda r: r.id)

    def _emit(
        self,
        out: list[ResolvedRef],
        f: ParsedFile,
        use: _Use,
        imp: Import,
        type_only: bool,
        name: str | None,
    ) -> None:
        module = self.resolve_module(imp.target, f.path)
        if module is None:
            return
        status: ReferenceStatus = module.status
        target_path = module.path
        candidates = module.candidates
        chain: tuple[str, ...] = ()
        via_barrel = False
        if target_path and name:
            followed = self.follow(target_path, name)
            status, chain, via_barrel = followed.status, followed.chain, followed.stopped
            target_path, candidates = followed.path, followed.candidates
        source = entity_id(f.path)
        target = entity_id(target_path) if target_path else None
        if target == source:
            return
        if status == "unresolved" and f.parse_errors:
            status = "parse_error"
        out.append(
            ResolvedRef(
                id=reference_id(f.path, use.line, use.kind, use.text, source),
                source=source,
                target=target,
                target_text=use.text,
                kind=use.kind,
                status=status,
                file=f.path,
                line=use.line,
                usage=use.usage,
                type_only=type_only,
                candidates=tuple(entity_id(c) for c in candidates),
                barrel_chain=chain,
                via_barrel=via_barrel,
            )
        )


class _Use:
    """What is being referenced, as written, and where."""

    __slots__ = ("kind", "line", "text", "usage")
    kind: ReferenceKind
    usage: Usage | None

    def __init__(self, text: str, kind: ReferenceKind, line: int, usage: Usage | None) -> None:
        self.text = text
        self.kind = kind
        self.line = line
        self.usage = usage


class _Followed:
    """Where a (file, name) export leads after following barrels."""

    __slots__ = ("candidates", "chain", "found", "path", "status", "stopped")
    status: ReferenceStatus

    def __init__(
        self,
        status: ReferenceStatus,
        path: str | None,
        chain: tuple[str, ...],
        *,
        stopped: bool = False,
        candidates: tuple[str, ...] = (),
        found: bool = False,
    ) -> None:
        self.status = status
        self.path = path
        self.chain = chain  # barrel files passed through, in order
        self.stopped = stopped  # could not finish: target stays at the last barrel
        self.candidates = candidates
        self.found = found  # the declaring file (or ambiguity) was reached


def _binding(f: ParsedFile, local: str) -> tuple[Import, ImportedName] | None:
    """The import that binds `local` in `f`, if any."""
    for imp in f.imports:
        if imp.kind == "import":
            for n in imp.names:
                if n.local == local:
                    return imp, n
    return None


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

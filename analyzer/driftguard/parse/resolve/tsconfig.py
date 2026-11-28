"""Workspace packages and effective tsconfig settings (pass 2, D1).

- Workspace packages: every indexed `package.json` with a `name` (configs under
  excluded paths never reach the index).
- Effective tsconfig for a file: the nearest `tsconfig.json` above it, with its
  `extends` chain (relative paths or workspace packages, arrays allowed, loop-
  guarded) merged child-over-parent like TypeScript. `paths` resolve against
  `baseUrl` when set, else against the tsconfig that defines them.
"""

import posixpath
from functools import cache
from typing import TYPE_CHECKING

import msgspec

if TYPE_CHECKING:
    from driftguard.parse.config import ConfigIndex, PackageJson, TsConfig

MAX_EXTENDS_DEPTH = 10
TSCONFIG = "tsconfig.json"


def join(*parts: str) -> str:
    """Repo-relative POSIX join + normalise (`a/b/../c` -> `a/c`, never `./`)."""
    path = posixpath.normpath(posixpath.join(*parts))
    return "" if path == "." else path


class PathRule(msgspec.Struct, frozen=True):
    pattern: str
    targets: tuple[str, ...]
    base: str  # directory the targets are relative to


class Effective(msgspec.Struct, frozen=True):
    paths: tuple[PathRule, ...] = ()
    base_url: str | None = None  # repo-relative directory
    out_dir: str | None = None
    root_dir: str | None = None


class Workspace:
    def __init__(self, configs: ConfigIndex) -> None:
        self.by_name: dict[str, list[PackageJson]] = {}
        for pkg in configs.packages:  # sorted by path
            if pkg.name and pkg.error is None:
                self.by_name.setdefault(pkg.name, []).append(pkg)
        # Declared library entry per package directory: ng-packagr first, then Vite.
        self.lib_entry: dict[str, str] = {
            posixpath.dirname(v.path): v.entry_file for v in configs.vite_libs if v.entry_file
        }
        self.lib_entry.update(
            (posixpath.dirname(ng.path), ng.entry_file)
            for ng in configs.ng_packages
            if ng.entry_file
        )
        self.dirs: list[tuple[str, PackageJson]] = sorted(
            ((posixpath.dirname(p.path), p) for ps in self.by_name.values() for p in ps),
            key=lambda d: (-len(d[0]), d[0]),
        )

    def match(self, specifier: str) -> tuple[list[PackageJson], str] | None:
        """Packages named by `specifier` (longest name first) and the subpath."""
        best: str | None = None
        for name in self.by_name:
            if (specifier == name or specifier.startswith(f"{name}/")) and (
                best is None or len(name) > len(best)
            ):
                best = name
        if best is None:
            return None
        return self.by_name[best], specifier[len(best) :].lstrip("/")

    def containing(self, path: str) -> tuple[PackageJson, str] | None:
        """The innermost workspace package whose directory contains `path`."""
        for directory, pkg in self.dirs:
            if directory and (path == directory or path.startswith(f"{directory}/")):
                return pkg, path[len(directory) :].lstrip("/")
        return None


class TsConfigs:
    def __init__(self, configs: ConfigIndex, workspace: Workspace) -> None:
        self.by_path: dict[str, TsConfig] = {t.path: t for t in configs.tsconfigs}
        self.workspace = workspace
        self._effective = cache(self._compute)
        self._nearest = cache(self._find_nearest)

    def nearest(self, directory: str) -> str | None:
        """Path of the nearest `tsconfig.json` in `directory` or above."""
        return self._nearest(directory)

    def _find_nearest(self, directory: str) -> str | None:
        candidate = join(directory, TSCONFIG)
        if candidate in self.by_path:
            return candidate
        if not directory:
            return None
        return self._nearest(posixpath.dirname(directory))

    def effective(self, tsconfig_path: str) -> Effective:
        return self._effective(tsconfig_path)

    def for_directory(self, directory: str) -> Effective:
        path = self.nearest(directory)
        return self.effective(path) if path else Effective()

    def _compute(self, path: str) -> Effective:
        return self._merge(path, leaf_dir=posixpath.dirname(path), seen=frozenset(), depth=0)

    def _merge(self, path: str, leaf_dir: str, seen: frozenset[str], depth: int) -> Effective:
        config = self.by_path.get(path)
        if config is None or path in seen or depth > MAX_EXTENDS_DEPTH:
            return Effective()
        here = posixpath.dirname(path)
        merged = Effective()
        for parent_spec in config.extends:  # later entries override earlier ones
            parent = self.resolve_extends(parent_spec, here)
            if parent is not None:
                merged = _overlay(merged, self._merge(parent, leaf_dir, seen | {path}, depth + 1))

        def local(value: str | None) -> str | None:
            return join(here, value.replace("${configDir}", leaf_dir)) if value else None

        base_url = local(config.base_url) if config.base_url is not None else merged.base_url
        paths = merged.paths
        if config.paths:
            paths_base = base_url if base_url is not None else here
            paths = tuple(
                PathRule(pattern=a.pattern, targets=a.targets, base=paths_base)
                for a in config.paths
            )
        return Effective(
            paths=paths,
            base_url=base_url,
            out_dir=local(config.out_dir) or merged.out_dir,
            root_dir=local(config.root_dir) or merged.root_dir,
        )

    def resolve_extends(self, spec: str, from_dir: str) -> str | None:
        if spec.startswith("."):
            base = join(from_dir, spec)
            for candidate in (base, f"{base}.json", join(base, TSCONFIG)):
                if candidate in self.by_path:
                    return candidate
            return None
        found = self.workspace.match(spec)
        if found is None:
            return None  # an external base config (e.g. @tsconfig/node20)
        packages, subpath = found
        pkg = packages[0]
        pkg_dir = posixpath.dirname(pkg.path)
        target = subpath or TSCONFIG
        for export in pkg.exports:
            if export.subpath in (f"./{subpath}", "./*"):
                mapped = export.target.replace("*", subpath)
                target = mapped
                break
        base = join(pkg_dir, target)
        for candidate in (base, f"{base}.json"):
            if candidate in self.by_path:
                return candidate
        return None


def _overlay(base: Effective, top: Effective) -> Effective:
    return Effective(
        paths=top.paths or base.paths,
        base_url=top.base_url if top.base_url is not None else base.base_url,
        out_dir=top.out_dir or base.out_dir,
        root_dir=top.root_dir or base.root_dir,
    )

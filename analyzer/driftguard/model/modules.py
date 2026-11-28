"""Module boundaries, packages and overview groups (stage 3, PLAN 3.3, D2).

- **Modules** come from build manifests (`pom.xml`, `build.gradle(.kts)`, named
  workspace `package.json`) and from the repo's feature-directory globs
  (`modules:` in corpus.yaml, e.g. Artemis's `src/main/webapp/app/*`). A file
  belongs to the innermost such directory above it; the repo root is the
  fallback module. Only directories holding analysed files become modules.
- **Packages:** the Java package, or the folder for TypeScript/Vue. A package
  spread over several modules (Java split packages) becomes one package per
  module, with `@<module path>` appended to its id.
- **Groups:** the corpus.yaml group map (first match wins), voted per module by
  its files so a module never straddles two boxes; without a map, one group per
  top-level directory.

Everything is keyed and sorted by path, so the result is independent of input
order.
"""

import posixpath
from collections import Counter
from pathlib import PurePosixPath
from typing import TYPE_CHECKING

import msgspec

from driftguard.model.types import node_id
from driftguard.parse.resolve.common import Coverage, coverage

if TYPE_CHECKING:
    from collections.abc import Iterable, Sequence

    from driftguard.config import RepoConfig
    from driftguard.model.types import Language, ParsedFile, ResolvedRef
    from driftguard.parse.config import ConfigIndex

ROOT = ""  # module path of the repo root
ROOT_NAME = "(root)"
DEFAULT_PACKAGE = "(default)"  # Java files without a package declaration


class Module(msgspec.Struct, frozen=True, kw_only=True):
    id: str  # `module:<path>`, `module:.` for the root
    path: str  # repo-relative directory, "" for the root
    name: str  # workspace package name, else the shortest unique path suffix
    group: str  # group id
    language: Language | None  # None when mixed
    files: tuple[str, ...]  # sorted


class Package(msgspec.Struct, frozen=True, kw_only=True):
    id: str
    name: str  # Java package, or the folder relative to its module
    path: str  # folder of its first file
    module: str  # module id
    files: tuple[str, ...]  # sorted


class Group(msgspec.Struct, frozen=True, kw_only=True):
    id: str  # `group:<name>`
    name: str
    collapsed: bool
    modules: tuple[str, ...]  # sorted module ids


class ModuleMap(msgspec.Struct, frozen=True, kw_only=True):
    groups: tuple[Group, ...]  # sorted by id
    modules: tuple[Module, ...]  # sorted by id
    packages: tuple[Package, ...]  # sorted by id
    module_of: dict[str, str]  # file -> module id
    package_of: dict[str, str]  # file -> package id


def module_id(path: str) -> str:
    return node_id("module", path or ".")


def build_modules(repo: RepoConfig, files: Sequence[ParsedFile], configs: ConfigIndex) -> ModuleMap:
    roots = _ModuleRoots(repo, configs)
    by_module: dict[str, list[ParsedFile]] = {}
    for f in sorted(files, key=lambda f: f.path):
        by_module.setdefault(roots.of(f.path), []).append(f)

    names = _names(sorted(by_module), roots.package_names)
    group_names = {path: _vote(repo, [f.path for f in fs]) for path, fs in by_module.items()}
    modules = tuple(
        sorted(
            (
                Module(
                    id=module_id(path),
                    path=path,
                    name=names[path],
                    group=node_id("group", group_names[path]),
                    language=_language(f.language for f in fs),
                    files=tuple(f.path for f in fs),
                )
                for path, fs in by_module.items()
            ),
            key=lambda m: m.id,
        )
    )
    collapsed = {g.name for g in repo.groups if g.collapsed}
    members: dict[str, list[str]] = {}
    for m in modules:
        members.setdefault(group_names[m.path], []).append(m.id)
    groups = tuple(
        sorted(
            (
                Group(
                    id=node_id("group", name),
                    name=name,
                    collapsed=name in collapsed,
                    modules=tuple(sorted(ids)),
                )
                for name, ids in members.items()
            ),
            key=lambda g: g.id,
        )
    )
    packages = _packages(by_module)
    return ModuleMap(
        groups=groups,
        modules=modules,
        packages=packages,
        module_of={f: m.id for m in modules for f in m.files},
        package_of={f: p.id for p in packages for f in p.files},
    )


def module_coverage(refs: Iterable[ResolvedRef], modules: ModuleMap) -> dict[str, Coverage]:
    """Coverage per module of the referencing file (D1), keyed and sorted by module id."""
    by_module: dict[str, list[ResolvedRef]] = {m.id: [] for m in modules.modules}
    for ref in refs:
        module = modules.module_of.get(ref.file)
        if module is not None:
            by_module[module].append(ref)
    return {m: coverage(rs) for m, rs in sorted(by_module.items())}


def group_coverage(per_module: dict[str, Coverage], modules: ModuleMap) -> dict[str, Coverage]:
    """Module coverage summed per group, keyed and sorted by group id."""
    return {g.id: _sum(per_module[m] for m in g.modules if m in per_module) for g in modules.groups}


# ------------------------------------------------------------------ internals


class _ModuleRoots:
    """Innermost module directory above a file, cached per directory."""

    def __init__(self, repo: RepoConfig, configs: ConfigIndex) -> None:
        self.package_names: dict[str, str] = {}
        for pkg in configs.packages:
            if pkg.name and pkg.error is None:
                self.package_names[posixpath.dirname(pkg.path)] = pkg.name
        self.manifest_dirs: frozenset[str] = frozenset(
            {*self.package_names, *(posixpath.dirname(m) for m in configs.manifests)}
        )
        self.patterns = repo.modules
        self._cache: dict[str, str] = {}

    def of(self, path: str) -> str:
        return self._dir(posixpath.dirname(path))

    def _dir(self, directory: str) -> str:
        found = self._cache.get(directory)
        if found is None:
            if not directory or self._is_module(directory):
                found = directory
            else:
                found = self._dir(posixpath.dirname(directory))
            self._cache[directory] = found
        return found

    def _is_module(self, directory: str) -> bool:
        if directory in self.manifest_dirs:
            return True
        pure = PurePosixPath(directory)
        return any(pure.full_match(pattern) for pattern in self.patterns)


def _names(paths: Sequence[str], package_names: dict[str, str]) -> dict[str, str]:
    """Package name if any, else the shortest path suffix no other module shares."""
    split = {p: p.split("/") for p in paths if p}
    names = {ROOT: ROOT_NAME} if ROOT in paths else {}
    for path, parts in split.items():
        if path in package_names:
            names[path] = package_names[path]
            continue
        for n in range(1, len(parts) + 1):
            suffix = parts[-n:]
            if not any(o[-n:] == suffix for q, o in split.items() if q != path):
                names[path] = "/".join(suffix)
                break
        else:
            names[path] = path
    return names


def _vote(repo: RepoConfig, files: Sequence[str]) -> str:
    """Group most of the module's files match; ties go to the earlier group in the map."""
    if not repo.groups:
        first = files[0].split("/", 1)
        return first[0] if len(first) > 1 else ROOT_NAME
    order = {g.name: i for i, g in enumerate(repo.groups)}
    votes = Counter(repo.group_of(f) or ROOT_NAME for f in files)
    return min(votes, key=lambda name: (-votes[name], order.get(name, len(order)), name))


def _language(languages: Iterable[Language]) -> Language | None:
    found = set(languages)
    return found.pop() if len(found) == 1 else None


def _packages(by_module: dict[str, list[ParsedFile]]) -> tuple[Package, ...]:
    units: dict[tuple[str, str], list[ParsedFile]] = {}
    for path, fs in by_module.items():
        for f in fs:
            units.setdefault((path, _package_key(f, path)), []).append(f)
    modules_per_key = Counter(key for _, key in units)
    packages: list[Package] = []
    for (module_path, key), fs in units.items():
        unique = modules_per_key[key] == 1
        packages.append(
            Package(
                id=node_id("package", key if unique else f"{key}@{module_path or '.'}"),
                name=_package_name(fs[0], key, module_path),
                path=posixpath.dirname(fs[0].path),
                module=module_id(module_path),
                files=tuple(f.path for f in fs),
            )
        )
    return tuple(sorted(packages, key=lambda p: p.id))


def _package_key(f: ParsedFile, module_path: str) -> str:
    if f.language == "java":
        return f.package or DEFAULT_PACKAGE
    return posixpath.dirname(f.path) or (module_path or ".")


def _package_name(f: ParsedFile, key: str, module_path: str) -> str:
    if f.language == "java":
        return key
    folder = posixpath.dirname(f.path)
    return posixpath.relpath(folder, module_path or ".") if folder != module_path else ROOT_NAME


def _sum(items: Iterable[Coverage]) -> Coverage:
    total = Coverage()
    for c in items:
        total = Coverage(
            resolved=total.resolved + c.resolved,
            ambiguous=total.ambiguous + c.ambiguous,
            unresolved=total.unresolved + c.unresolved,
            external=total.external + c.external,
            parse_error=total.parse_error + c.parse_error,
        )
    return total

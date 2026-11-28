"""Module boundaries, packages, groups and per-module coverage (PLAN 3.3, D1, D2)."""

import posixpath
import random

import msgspec
import pytest

from driftguard.config import ModuleGroup, RepoConfig, Snapshots
from driftguard.model.modules import ModuleMap, build_modules, group_coverage, module_coverage
from driftguard.model.types import Language, ParsedFile, ReferenceStatus, ResolvedRef
from driftguard.parse.config import ConfigIndex, PackageJson

SHA = "0" * 40


def _repo(modules: tuple[str, ...] = (), groups: tuple[ModuleGroup, ...] = ()) -> RepoConfig:
    return RepoConfig(
        id="demo",
        url="https://example.com/demo",
        role="robustness",
        snapshots=Snapshots(head=SHA),
        languages=("java", "typescript"),
        modules=modules,
        groups=groups,
    )


def _file(path: str, package: str = "") -> ParsedFile:
    language: Language = "java" if path.endswith(".java") else "typescript"
    return ParsedFile(
        path=path,
        language=language,
        content_hash="0",
        package=package if language == "java" else posixpath.dirname(path),
        loc=1,
        imports=(),
        types=(),
        refs=(),
    )


FILES = [
    _file("server/src/main/java/org/acme/core/A.java", "org.acme.core"),
    _file("server/src/main/java/org/acme/core/B.java", "org.acme.core"),
    _file("server/spi/src/main/java/org/acme/core/C.java", "org.acme.core"),  # split package
    _file("server/spi/src/main/java/org/acme/spi/D.java", "org.acme.spi"),
    _file("web/app/exam/exam.service.ts"),
    _file("web/app/exam/ui/exam.component.ts"),
    _file("web/app/course/course.ts"),
    _file("web/app/main.ts"),
    _file("packages/ui/src/button.ts"),
    _file("packages/ui/index.ts"),
    _file("scripts/build.ts"),
]
CONFIGS = ConfigIndex(
    packages=(
        PackageJson(path="package.json"),  # unnamed root: no extra boundary
        PackageJson(path="packages/ui/package.json", name="@acme/ui"),
        PackageJson(path="packages/ui/src/package.json"),  # unnamed: not a module
    ),
    manifests=("server/pom.xml", "server/spi/pom.xml", "pom.xml"),
)


def _map(repo: RepoConfig | None = None, files: list[ParsedFile] | None = None) -> ModuleMap:
    return build_modules(repo or _repo(modules=("web/app/*",)), files or FILES, CONFIGS)


def test_modules_from_manifests_workspace_packages_and_feature_dirs() -> None:
    mm = _map()
    assert {m.id: m.name for m in mm.modules} == {
        "module:.": "(root)",
        "module:packages/ui": "@acme/ui",
        "module:server": "server",
        "module:server/spi": "spi",
        "module:web/app/course": "course",
        "module:web/app/exam": "exam",
    }
    assert mm.module_of["web/app/exam/ui/exam.component.ts"] == "module:web/app/exam"
    assert mm.module_of["web/app/main.ts"] == "module:."  # outside every feature dir
    assert mm.module_of["packages/ui/src/button.ts"] == "module:packages/ui"


def test_split_java_packages_get_one_node_per_module() -> None:
    mm = _map()
    assert mm.package_of["server/src/main/java/org/acme/core/A.java"] == (
        "package:org.acme.core@server"
    )
    assert mm.package_of["server/spi/src/main/java/org/acme/core/C.java"] == (
        "package:org.acme.core@server/spi"
    )
    assert mm.package_of["server/spi/src/main/java/org/acme/spi/D.java"] == "package:org.acme.spi"
    names = {p.id: p.name for p in mm.packages}
    assert names["package:web/app/exam/ui"] == "ui"
    assert names["package:web/app/exam"] == "(root)"


def test_default_groups_are_top_level_directories() -> None:
    mm = _map()
    assert {g.id: g.modules for g in mm.groups} == {
        "group:packages": ("module:packages/ui",),
        "group:scripts": ("module:.",),  # the root module's first file decides
        "group:server": ("module:server", "module:server/spi"),
        "group:web": ("module:web/app/course", "module:web/app/exam"),
    }


def test_group_map_votes_per_module_first_match_wins() -> None:
    repo = _repo(
        modules=("web/app/*",),
        groups=(
            ModuleGroup(name="exam", paths=("web/app/exam/**", "server/**"), collapsed=True),
            ModuleGroup(name="client", paths=("web/**",)),
            ModuleGroup(name="other", paths=("**",)),
        ),
    )
    mm = _map(repo)
    groups = {g.id: g for g in mm.groups}
    assert groups["group:exam"].modules == (
        "module:server",
        "module:server/spi",
        "module:web/app/exam",
    )
    assert groups["group:exam"].collapsed
    # the root module has web/app/main.ts (client) and scripts/build.ts (other): tie -> map order
    assert groups["group:client"].modules == ("module:.", "module:web/app/course")
    assert "group:other" in groups  # packages/ui


def test_independent_of_input_order() -> None:
    shuffled = FILES[:]
    random.Random(7).shuffle(shuffled)
    assert msgspec.json.encode(_map(files=shuffled)) == msgspec.json.encode(_map())


def _ref(file: str, status: ReferenceStatus) -> ResolvedRef:
    return ResolvedRef(
        id=f"r-{file}-{status}",
        source="class:x",
        target=None,
        target_text="x",
        kind="import",
        status=status,
        file=file,
        line=1,
    )


def test_coverage_per_module_and_group() -> None:
    mm = _map()
    refs = [
        _ref("web/app/exam/exam.service.ts", "resolved"),
        _ref("web/app/exam/exam.service.ts", "unresolved"),
        _ref("web/app/exam/ui/exam.component.ts", "external"),
        _ref("web/app/course/course.ts", "ambiguous"),
    ]
    per_module = module_coverage(refs, mm)
    assert list(per_module) == sorted(per_module)
    exam = per_module["module:web/app/exam"]
    assert (exam.resolved, exam.unresolved, exam.external, exam.ratio) == (1, 1, 1, 0.5)
    assert per_module["module:server"].ratio is None  # nothing internal referenced
    web = group_coverage(per_module, mm)["group:web"]
    assert (web.resolved, web.ambiguous, web.unresolved) == (1, 1, 1)
    assert web.ratio == pytest.approx(0.333333)

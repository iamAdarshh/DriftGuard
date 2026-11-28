"""Which repo paths the analyzer reads: source files and build configs, minus excludes."""

from pathlib import PurePosixPath

from driftguard.parse.config import is_config
from driftguard.parse.driver import is_supported

# Generated, vendored and template code never says anything about the design.
# `.d.ts` stays in: relative imports must be able to resolve to it (D1).
GENERATED_EXCLUDES: tuple[str, ...] = (
    "**/node_modules/**",
    "**/vendor/**",
    "**/generated/**",
    "**/generated-sources/**",
    "**/resources/templates/**",  # code-generation templates (`package ${packageName};`)
    "**/*.min.js",
)
# Tests and fixtures are excluded for every repo (D9): the analysed lines then
# match the eligibility count, and hotspots only see production files.
# No `*Test.java` pattern: production classes such as `SeededStructuralTests` exist.
TEST_EXCLUDES: tuple[str, ...] = (
    "**/src/test/**",
    "**/test/**",
    "**/tests/**",
    "**/testsuite/**",
    "**/__tests__/**",
    "**/__mocks__/**",
    "**/fixtures/**",
    "**/__fixtures__/**",
    "**/e2e/**",
    "**/*.spec.ts",
    "**/*.spec.tsx",
    "**/*.test.ts",
    "**/*.test.tsx",
    "**/*.spec.vue",
)
DEFAULT_EXCLUDES: tuple[str, ...] = GENERATED_EXCLUDES + TEST_EXCLUDES

# Build output directories. Not globs: `**/build/**` would also drop Java packages
# named `build` (Artemis `...programming.domain.build`). They count as output only
# before any `src` segment: `packages/cli/dist/x.ts`, `build/generated/...`.
OUTPUT_DIRS: frozenset[str] = frozenset({"build", "dist", "out", "target"})


def is_build_output(path: str) -> bool:
    for segment in path.split("/")[:-1]:
        if segment == "src":
            return False
        if segment in OUTPUT_DIRS:
            return True
    return False


class PathFilter:
    """`**`-aware glob excludes (PurePosixPath.full_match) on repo-relative paths."""

    __slots__ = ("_patterns",)

    def __init__(self, excludes: tuple[str, ...] = (), *, defaults: bool = True) -> None:
        self._patterns = tuple(sorted({*(DEFAULT_EXCLUDES if defaults else ()), *excludes}))

    @property
    def patterns(self) -> tuple[str, ...]:
        return self._patterns

    def excluded(self, path: str) -> bool:
        if is_build_output(path):
            return True
        pure = PurePosixPath(path)
        return any(pure.full_match(pattern) for pattern in self._patterns)

    def __call__(self, path: str) -> bool:
        """True if the path is analysed."""
        return is_supported(path) and not self.excluded(path)

    def config(self, path: str) -> bool:
        """True for build configs the resolver reads (tsconfig, package.json, ...)."""
        return is_config(path) and not self.excluded(path)

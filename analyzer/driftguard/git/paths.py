"""Which repo paths the analyzer looks at: supported source files minus excludes."""

from pathlib import PurePosixPath

from driftguard.parse.driver import is_supported

# Generated, vendored and template code never says anything about the design.
DEFAULT_EXCLUDES: tuple[str, ...] = (
    "**/node_modules/**",
    "**/dist/**",
    "**/build/**",
    "**/target/**",
    "**/vendor/**",
    "**/generated/**",
    "**/generated-sources/**",
    "**/resources/templates/**",  # code-generation templates (`package ${packageName};`)
    "**/*.d.ts",
    "**/*.min.js",
)


class PathFilter:
    """`**`-aware glob excludes (PurePosixPath.full_match) on repo-relative paths."""

    __slots__ = ("_patterns",)

    def __init__(self, excludes: tuple[str, ...] = (), *, defaults: bool = True) -> None:
        self._patterns = tuple(sorted({*(DEFAULT_EXCLUDES if defaults else ()), *excludes}))

    @property
    def patterns(self) -> tuple[str, ...]:
        return self._patterns

    def excluded(self, path: str) -> bool:
        pure = PurePosixPath(path)
        return any(pure.full_match(pattern) for pattern in self._patterns)

    def __call__(self, path: str) -> bool:
        """True if the path is analysed."""
        return is_supported(path) and not self.excluded(path)

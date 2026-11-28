"""A scripted git repo with fixed dates, shared by the git/ tests.

c1 2024-01-10  add src/a/A.java, src/a/B.java, web/x.ts, docs.md
c2 2024-06-01  edit A, B
c3 2025-01-15  move src/a/A.java -> src/core/A.java (+ edit), edit B; Co-authored-by trailer
c4 2025-04-01  60 generated files + edit B   (> 50 files: no churn / co-change)
c5 2025-06-01  edit src/core/A.java, web/x.ts
c6 2025-07-01  dependabot[bot] edits web/x.ts   (bot: provenance only, no activity)
"""

import os
import subprocess
from typing import TYPE_CHECKING

import pytest

if TYPE_CHECKING:
    from pathlib import Path

JAVA_BODY = "".join(f"    int field{i};\n" for i in range(20))


def _run(
    repo: Path, *args: str, when: str | None = None, author: tuple[str, str] | None = None
) -> str:
    env = {**os.environ, "GIT_CONFIG_NOSYSTEM": "1", "HOME": str(repo)}
    if when is not None:
        env |= {"GIT_AUTHOR_DATE": when, "GIT_COMMITTER_DATE": when}
    if author is not None:
        env |= {"GIT_AUTHOR_NAME": author[0], "GIT_AUTHOR_EMAIL": author[1]}
    out = subprocess.run(
        ["git", *args], cwd=repo, env=env, check=True, capture_output=True, text=True
    )
    return out.stdout.strip()


def _write(repo: Path, path: str, content: str) -> None:
    target = repo / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(content)


def _commit(repo: Path, message: str, when: str, author: tuple[str, str] | None = None) -> str:
    _run(repo, "add", "-A")
    _run(repo, "commit", "-q", "-m", message, when=when, author=author)
    return _run(repo, "rev-parse", "HEAD")


class Scripted:
    def __init__(self, path: Path, shas: list[str]) -> None:
        self.path = path
        self.shas = shas  # c1..c6


@pytest.fixture(scope="session")
def scripted(tmp_path_factory: pytest.TempPathFactory) -> Scripted:
    repo = tmp_path_factory.mktemp("scripted")
    _run(repo, "init", "-q", "-b", "main")
    _run(repo, "config", "user.email", "Dev@Example.com")
    _run(repo, "config", "user.name", "Dev")
    shas: list[str] = []

    _write(repo, "src/a/A.java", f"class A {{\n{JAVA_BODY}}}\n")
    _write(repo, "src/a/B.java", f"class B {{\n{JAVA_BODY}}}\n")
    _write(repo, "web/x.ts", "export const x = 1;\n")
    _write(repo, "docs.md", "# docs\n")
    shas.append(_commit(repo, "init", "2024-01-10T12:00:00Z"))

    _write(repo, "src/a/A.java", f"class A {{\n{JAVA_BODY}    int a2;\n}}\n")
    _write(repo, "src/a/B.java", f"class B {{\n{JAVA_BODY}    int b2;\n}}\n")
    shas.append(_commit(repo, "feat: grow A and B", "2024-06-01T12:00:00Z"))

    (repo / "src/core").mkdir()
    _run(repo, "mv", "src/a/A.java", "src/core/A.java")
    _write(repo, "src/core/A.java", f"class A {{\n{JAVA_BODY}    int a2;\n    int a3;\n}}\n")
    _write(repo, "src/a/B.java", f"class B {{\n{JAVA_BODY}    int b2;\n    int b3;\n}}\n")
    shas.append(
        _commit(
            repo,
            "refactor: move A to core\n\nCo-authored-by: Bot <BOT@AI.dev>",
            "2025-01-15T12:00:00Z",
        )
    )

    for i in range(60):
        _write(repo, f"gen/F{i}.java", f"class F{i} {{}}\n")
    _write(
        repo, "src/a/B.java", f"class B {{\n{JAVA_BODY}    int b2;\n    int b3;\n    int b4;\n}}\n"
    )
    shas.append(_commit(repo, "chore: generate", "2025-04-01T12:00:00Z"))

    _write(
        repo,
        "src/core/A.java",
        f"class A {{\n{JAVA_BODY}    int a2;\n    int a3;\n    int a4;\n}}\n",
    )
    _write(repo, "web/x.ts", "export const x = 2;\n")
    shas.append(_commit(repo, "fix: A and x", "2025-06-01T12:00:00Z"))

    _write(repo, "web/x.ts", "export const x = 3;\n")
    bot = ("dependabot[bot]", "49699333+dependabot[bot]@users.noreply.github.com")
    shas.append(_commit(repo, "chore(deps): bump", "2025-07-01T12:00:00Z", author=bot))
    return Scripted(repo, shas)

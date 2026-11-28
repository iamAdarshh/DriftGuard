from datetime import date
from typing import TYPE_CHECKING

import msgspec
import pytest

from driftguard.git.history import is_bot_author, parse_log, read_history
from driftguard.git.paths import PathFilter

if TYPE_CHECKING:
    from driftguard.model.types import History
    from tests.git.conftest import Scripted


def _history(scripted: Scripted, since: date = date(2024, 1, 1)) -> History:
    return read_history(scripted.path, scripted.shas[5], since=since, include=PathFilter())


def test_commits_follow_renames_flag_bots_and_drop_bulk(scripted: Scripted) -> None:
    history = _history(scripted)
    c1, c2, c3, _, c5, c6 = scripted.shas
    assert [c.sha for c in history.commits] == [c1, c2, c3, c5, c6]  # c4 touches > 50 files
    by_sha = {c.sha: c for c in history.commits}
    # c1/c2 touched src/a/A.java; it is attributed to its path at the snapshot
    assert by_sha[c1].files == ("src/a/B.java", "src/core/A.java", "web/x.ts")
    assert by_sha[c2].files == ("src/a/B.java", "src/core/A.java")
    assert by_sha[c3].message == "refactor: move A to core"
    assert by_sha[c3].co_authors == ("bot@ai.dev",)
    assert by_sha[c1].author == "dev@example.com"
    assert [c.is_bot for c in history.commits] == [False, False, False, False, True]
    assert (history.excluded_bulk, history.excluded_bot) == (1, 1)


def test_renames_recorded_even_for_bulk_commits(scripted: Scripted) -> None:
    renames = [(r.old_path, r.new_path, r.sha) for r in _history(scripted).renames]
    assert renames == [("src/a/A.java", "src/core/A.java", scripted.shas[2])]


def test_activity_excludes_bot_and_bulk_commits(scripted: Scripted) -> None:
    churn = {c.path: c for c in _history(scripted).churn}
    assert churn["src/core/A.java"].commits == 4  # c1, c2, c3, c5
    assert churn["src/a/B.java"].commits == 3  # c1, c2, c3 (c4 is bulk)
    assert churn["web/x.ts"].commits == 2  # c1, c5 (c6 is a bot)
    assert churn["src/core/A.java"].authors == 1


def test_window_is_anchored_by_since(scripted: Scripted) -> None:
    history = _history(scripted, since=date(2024, 7, 1))
    assert history.since == "2024-07-01"
    c3, c5, c6 = scripted.shas[2], scripted.shas[4], scripted.shas[5]
    assert [c.sha for c in history.commits] == [c3, c5, c6]
    churn = {c.path: c.commits for c in history.churn}
    assert churn == {"src/a/B.java": 1, "src/core/A.java": 2, "web/x.ts": 1}
    x = next(c for c in history.churn if c.path == "web/x.ts")
    assert (x.lines_added, x.lines_deleted) == (1, 1)


def test_history_is_deterministic(scripted: Scripted) -> None:
    first = msgspec.msgpack.encode(_history(scripted))
    assert msgspec.msgpack.encode(_history(scripted)) == first


@pytest.mark.parametrize(
    ("email", "name", "expected"),
    [
        ("49699333+dependabot[bot]@users.noreply.github.com", "dependabot[bot]", True),
        ("41898282+github-actions[bot]@users.noreply.github.com", "github-actions[bot]", True),
        ("bot@renovateapp.com", "Renovate Bot", True),
        ("ci-bot@example.com", "CI", True),
        ("abbott@example.com", "Jane Abbott", False),
        ("robot.dev@example.com", "Robo Dev", False),
        ("dev@example.com", "Dev", False),
    ],
)
def test_bot_authors(email: str, name: str, expected: bool) -> None:
    assert is_bot_author(email, name) is expected


def test_parse_log_handles_binary_and_empty_trailers() -> None:
    record = "\x1eabc\x1f100\x1fA@X\x1fA\x1fmsg\x1f\x1f\x00\n-\t-\timg.png\x003\t1\tsrc/A.java\x00"
    (commit,) = parse_log(record)
    assert commit.co_authors == ()
    assert [(c.path, c.added, c.deleted) for c in commit.changes] == [
        ("img.png", 0, 0),
        ("src/A.java", 3, 1),
    ]

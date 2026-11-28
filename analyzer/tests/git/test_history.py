from datetime import date
from typing import TYPE_CHECKING

import msgspec

from driftguard.git.history import parse_log, read_history
from driftguard.git.paths import PathFilter

if TYPE_CHECKING:
    from driftguard.model.types import History
    from tests.git.conftest import Scripted


def _history(scripted: Scripted) -> History:
    return read_history(
        scripted.path,
        scripted.shas[4],
        since=date(2024, 1, 1),
        churn_since=date(2025, 1, 1),
        include=PathFilter(),
    )


def test_commits_follow_renames_and_skip_bulk_commits(scripted: Scripted) -> None:
    history = _history(scripted)
    c1, c2, c3, _, c5 = scripted.shas
    assert [c.sha for c in history.commits] == [c1, c2, c3, c5]  # c4 touches > 50 files
    by_sha = {c.sha: c for c in history.commits}
    # c1/c2 touched src/a/A.java; it is attributed to its path at head
    assert by_sha[c1].files == ("src/a/B.java", "src/core/A.java", "web/x.ts")
    assert by_sha[c2].files == ("src/a/B.java", "src/core/A.java")
    assert by_sha[c3].message == "refactor: move A to core"
    assert by_sha[c3].co_authors == ("bot@ai.dev",)
    assert by_sha[c1].author == "dev@example.com"


def test_renames_recorded_even_for_bulk_commits(scripted: Scripted) -> None:
    renames = [(r.old_path, r.new_path, r.sha) for r in _history(scripted).renames]
    assert renames == [("src/a/A.java", "src/core/A.java", scripted.shas[2])]


def test_churn_counts_only_the_churn_window(scripted: Scripted) -> None:
    churn = {c.path: c for c in _history(scripted).churn}
    assert set(churn) == {"src/a/B.java", "src/core/A.java", "web/x.ts"}
    assert churn["src/core/A.java"].commits == 2  # c3 + c5 (c1, c2 before the window)
    assert churn["src/a/B.java"].commits == 1  # c3 (c4 is a bulk commit)
    assert churn["src/core/A.java"].authors == 1
    assert churn["web/x.ts"].lines_added == 1
    assert churn["web/x.ts"].lines_deleted == 1


def test_co_change_pairs_across_renames(scripted: Scripted) -> None:
    pairs = {(c.a, c.b): c.count for c in _history(scripted).co_change}
    assert pairs == {
        ("src/a/B.java", "src/core/A.java"): 3,  # c1, c2, c3
        ("src/core/A.java", "web/x.ts"): 2,  # c1, c5
    }  # (B, x) seen once: below the minimum


def test_history_is_deterministic(scripted: Scripted) -> None:
    first = msgspec.msgpack.encode(_history(scripted))
    assert msgspec.msgpack.encode(_history(scripted)) == first


def test_parse_log_handles_binary_and_empty_trailers() -> None:
    record = "\x1eabc\x1f100\x1fA@X\x1fmsg\x1f\x1f\x00\n-\t-\timg.png\x003\t1\tsrc/A.java\x00"
    (commit,) = parse_log(record)
    assert commit.co_authors == ()
    assert [(c.path, c.added, c.deleted) for c in commit.changes] == [
        ("img.png", 0, 0),
        ("src/A.java", 3, 1),
    ]

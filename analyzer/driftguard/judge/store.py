"""SQLite-backed judgement cache and pre-dispatch budget reservations."""

import sqlite3
import time
from contextlib import closing
from dataclasses import dataclass
from decimal import ROUND_CEILING
from typing import TYPE_CHECKING

from driftguard.judge.gateway import Completion

if TYPE_CHECKING:
    from collections.abc import Sequence
    from datetime import date
    from decimal import Decimal
    from pathlib import Path

    from driftguard.schema import LedgerEntry

MICRO_EUROS = 1_000_000
DAILY_BUDGET = 150 * MICRO_EUROS


@dataclass(frozen=True, slots=True)
class ExplainSlot:
    repo: str
    sha: str
    finding: str
    mode: str


@dataclass(frozen=True, slots=True)
class Pricing:
    """Provider currency per million tokens."""

    input_per_million: Decimal
    output_per_million: Decimal

    def __post_init__(self) -> None:
        if any(
            not rate.is_finite() or rate < 0
            for rate in (self.input_per_million, self.output_per_million)
        ):
            raise ValueError("token prices must be finite and non-negative")

    def cost(self, input_tokens: int, output_tokens: int) -> int:
        """Round upward to integer millionths of the provider currency."""
        amount = self.input_per_million * input_tokens + self.output_per_million * output_tokens
        return int(amount.to_integral_value(rounding=ROUND_CEILING))


class JudgeStore:
    """Use one database for all runs sharing the team's allowance."""

    def __init__(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        with closing(sqlite3.connect(self.path)) as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS cached_responses (
                    key TEXT PRIMARY KEY, text TEXT NOT NULL,
                    input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS usage (
                    id INTEGER PRIMARY KEY, day TEXT NOT NULL, key TEXT NOT NULL,
                    cost INTEGER NOT NULL, pending INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS usage_by_day ON usage(day);
                CREATE TABLE IF NOT EXISTS onboarding_usage (
                    id INTEGER PRIMARY KEY, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    repo TEXT NOT NULL, sha TEXT NOT NULL, model TEXT NOT NULL,
                    input_tokens INTEGER NOT NULL, output_tokens INTEGER NOT NULL,
                    cost_eur REAL, cost_usd REAL, cached INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS judge_packets (
                    repo TEXT NOT NULL, sha TEXT NOT NULL, finding TEXT NOT NULL,
                    judgement TEXT NOT NULL, packet TEXT NOT NULL,
                    PRIMARY KEY (repo, sha, finding)
                );
                CREATE TABLE IF NOT EXISTS explanations (
                    repo TEXT NOT NULL, sha TEXT NOT NULL, finding TEXT NOT NULL,
                    mode TEXT NOT NULL,
                    reservation INTEGER NOT NULL UNIQUE, started REAL NOT NULL,
                    input_tokens INTEGER, output_tokens INTEGER,
                    PRIMARY KEY (repo, sha, finding, mode)
                );
                """)

    def get(self, key: str) -> Completion | None:
        with closing(sqlite3.connect(self.path)) as db:
            row = db.execute(
                "SELECT text, input_tokens, output_tokens FROM cached_responses WHERE key = ?",
                (key,),
            ).fetchone()
        return None if row is None else Completion(str(row[0]), int(row[1]), int(row[2]))

    def record_onboarding(self, repo: str, sha: str, entries: Sequence[LedgerEntry]) -> None:
        """Record draft usage separately from the per-analysis judgement ledger."""
        if entries:
            with closing(sqlite3.connect(self.path)) as db, db:
                db.executemany(
                    """INSERT INTO onboarding_usage
                       (repo, sha, model, input_tokens, output_tokens, cost_eur, cost_usd, cached)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
                    (
                        (
                            repo,
                            sha,
                            entry.model,
                            entry.input_tokens,
                            entry.output_tokens,
                            entry.cost_eur,
                            entry.cost_usd,
                            entry.cached,
                        )
                        for entry in entries
                    ),
                )

    def reserve(
        self, day: date, key: str, cost: int, slot: ExplainSlot | None = None
    ) -> int | None:
        if not 0 <= cost <= DAILY_BUDGET:
            return None
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            spent = int(
                db.execute(
                    "SELECT COALESCE(SUM(cost), 0) FROM usage WHERE day = ?", (day.isoformat(),)
                ).fetchone()[0]
            )
            if (
                spent + cost > DAILY_BUDGET
                or db.execute(
                    """SELECT 1 FROM cached_responses WHERE key = ?
                   UNION ALL SELECT 1 FROM usage WHERE day = ? AND key = ? AND pending = 1""",
                    (key, day.isoformat(), key),
                ).fetchone()
                is not None
            ):
                return None
            if (
                slot
                and db.execute(
                    "SELECT 1 FROM explanations WHERE repo=? AND sha=? AND finding=? AND mode=?",
                    (slot.repo, slot.sha, slot.finding, slot.mode),
                ).fetchone()
                is not None
            ):
                return None
            reservation = db.execute(
                "INSERT INTO usage (day, key, cost, pending) VALUES (?, ?, ?, 1)",
                (day.isoformat(), key, cost),
            ).lastrowid
            if slot and reservation is not None:
                db.execute(
                    """INSERT INTO explanations (repo, sha, finding, mode, reservation, started)
                       VALUES (?, ?, ?, ?, ?, ?)""",
                    (slot.repo, slot.sha, slot.finding, slot.mode, reservation, time.time()),
                )
            return reservation

    def finish(
        self,
        reservation: int,
        cost: int,
        accepted: Completion | None,
        *,
        tokens: tuple[int, int] | None = None,
        dispatched: bool = True,
    ) -> None:
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE usage SET cost = ?, pending = 0 WHERE id = ?", (cost, reservation))
            if not dispatched:
                db.execute("DELETE FROM explanations WHERE reservation = ?", (reservation,))
            elif tokens is not None:
                db.execute(
                    "UPDATE explanations SET input_tokens=?, output_tokens=? WHERE reservation=?",
                    (*tokens, reservation),
                )
            if accepted is not None:
                db.execute(
                    """INSERT OR IGNORE INTO cached_responses
                           (key, text, input_tokens, output_tokens)
                       SELECT key, ?, ?, ? FROM usage WHERE id = ?""",
                    (accepted.text, accepted.input_tokens, accepted.output_tokens, reservation),
                )

    def save_packet(self, repo: str, sha: str, finding: str, judgement: str, packet: str) -> None:
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute(
                "INSERT OR REPLACE INTO judge_packets VALUES (?, ?, ?, ?, ?)",
                (repo, sha, finding, judgement, packet),
            )

    def get_packet(self, repo: str, sha: str, finding: str, judgement: str) -> str | None:
        with closing(sqlite3.connect(self.path)) as db:
            row = db.execute(
                "SELECT packet FROM judge_packets "
                "WHERE repo=? AND sha=? AND finding=? AND judgement=?",
                (repo, sha, finding, judgement),
            ).fetchone()
        return str(row[0]) if row is not None else None

    def explanation(self, slot: ExplainSlot, key: str) -> tuple[bool, Completion | None] | None:
        """Return pending status and the accepted answer for an existing slot."""
        with closing(sqlite3.connect(self.path)) as db:
            row = db.execute(
                """SELECT u.pending, e.started, c.text, c.input_tokens, c.output_tokens, u.key
                   FROM explanations e JOIN usage u ON u.id=e.reservation
                   LEFT JOIN cached_responses c ON c.key=u.key
                   WHERE repo=? AND sha=? AND finding=? AND mode=?""",
                (slot.repo, slot.sha, slot.finding, slot.mode),
            ).fetchone()
        if row is None:
            return None
        if row[2] is not None and row[5] == key:
            return False, Completion(str(row[2]), int(row[3]), int(row[4]))
        return bool(row[0]) and time.time() - float(row[1]) < 180, None

    def explanation_usage(self, repo: str, sha: str) -> list[tuple[str, str, int, int, int]]:
        with closing(sqlite3.connect(self.path)) as db:
            rows = db.execute(
                """SELECT e.finding, e.mode, e.input_tokens, e.output_tokens, u.cost
                   FROM explanations e JOIN usage u ON u.id=e.reservation
                   WHERE repo=? AND sha=? AND u.pending=0 ORDER BY e.reservation""",
                (repo, sha),
            ).fetchall()
        return [(str(f), str(m), int(i or 0), int(o or 0), int(c)) for f, m, i, o, c in rows]

"""SQLite-backed judgement cache and pre-dispatch budget reservations."""

import sqlite3
from contextlib import closing
from dataclasses import dataclass
from decimal import ROUND_CEILING
from typing import TYPE_CHECKING

from driftguard.judge.gateway import Completion

if TYPE_CHECKING:
    from datetime import date
    from decimal import Decimal
    from pathlib import Path

MICRO_EUROS = 1_000_000
DAILY_BUDGET = 150 * MICRO_EUROS


@dataclass(frozen=True, slots=True)
class Pricing:
    """Euros per million tokens, using the verified gateway tariff."""

    input_per_million: Decimal
    output_per_million: Decimal

    def __post_init__(self) -> None:
        if any(
            not rate.is_finite() or rate < 0
            for rate in (self.input_per_million, self.output_per_million)
        ):
            raise ValueError("token prices must be finite and non-negative")

    def cost(self, input_tokens: int, output_tokens: int) -> int:
        """Round upward to integer micro-euros for the reservation and ledger."""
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
                """)

    def get(self, key: str) -> Completion | None:
        with closing(sqlite3.connect(self.path)) as db:
            row = db.execute(
                "SELECT text, input_tokens, output_tokens FROM cached_responses WHERE key = ?",
                (key,),
            ).fetchone()
        return None if row is None else Completion(str(row[0]), int(row[1]), int(row[2]))

    def reserve(self, day: date, key: str, cost: int) -> int | None:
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
            return db.execute(
                "INSERT INTO usage (day, key, cost, pending) VALUES (?, ?, ?, 1)",
                (day.isoformat(), key, cost),
            ).lastrowid

    def finish(self, reservation: int, cost: int, accepted: Completion | None) -> None:
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE usage SET cost = ?, pending = 0 WHERE id = ?", (cost, reservation))
            if accepted is not None:
                db.execute(
                    """INSERT OR IGNORE INTO cached_responses
                           (key, text, input_tokens, output_tokens)
                       SELECT key, ?, ?, ? FROM usage WHERE id = ?""",
                    (accepted.text, accepted.input_tokens, accepted.output_tokens, reservation),
                )

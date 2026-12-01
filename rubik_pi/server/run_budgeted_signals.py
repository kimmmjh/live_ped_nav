"""Run the deployed signal API with a persistent 800-request KST daily allowance."""
from contextlib import closing
from datetime import datetime, timedelta
import math
from pathlib import Path
import sqlite3
import time

from requests.adapters import HTTPAdapter

from demos.live_signal_map import Client, DataError
from server import signals


DAILY_LIMIT = 800
KST = signals.KST
BUDGET_DB = Path(__file__).resolve().parent.parent / "tdata-usage.sqlite3"


class DailyBudgetAdapter(HTTPAdapter):
    def __init__(self, path, limit=DAILY_LIMIT, *, clock=time.time):
        super().__init__(max_retries=0)
        self.path = path
        self.limit = limit
        self.clock = clock
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute(
                "CREATE TABLE IF NOT EXISTS requests_by_day "
                "(day TEXT PRIMARY KEY, attempts INTEGER NOT NULL)"
            )

    def reserve(self):
        try:
            with closing(sqlite3.connect(self.path)) as db, db:
                db.execute("BEGIN IMMEDIATE")
                now = datetime.fromtimestamp(self.clock(), KST)
                result = db.execute(
                    "INSERT INTO requests_by_day (day, attempts) VALUES (?, 1) "
                    "ON CONFLICT(day) DO UPDATE SET attempts = attempts + 1 "
                    "WHERE attempts < ?",
                    (now.date().isoformat(), self.limit),
                )
                if result.rowcount != 1:
                    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
                    retry = math.ceil((midnight + timedelta(days=1) - now).total_seconds())
                    raise DataError("Daily TDATA allowance reached", max(1, retry))
        except sqlite3.Error:
            raise DataError("TDATA allowance counter unavailable", 60) from None

    def calls_on(self, day):
        try:
            with closing(sqlite3.connect(self.path)) as db:
                row = db.execute("SELECT attempts FROM requests_by_day WHERE day = ?", (day.isoformat(),)).fetchone()
                return row[0] if row else 0
        except sqlite3.Error:
            raise DataError("TDATA allowance counter unavailable", 60) from None

    def send(self, request, **kwargs):
        self.reserve()
        return super().send(request, **kwargs)


class BudgetedClient(Client):
    def __init__(self, signal_key, map_key):
        super().__init__(signal_key, map_key)
        self.budget = DailyBudgetAdapter(BUDGET_DB)
        self.session.mount("https://", self.budget)
        self.session.mount("http://", self.budget)

    def calls_on(self, day):
        return self.budget.calls_on(day)


if __name__ == "__main__":
    signals.Client = BudgetedClient
    signals.main()

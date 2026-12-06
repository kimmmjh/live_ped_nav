"""Persistent, paginated photo records for test capture sessions."""

from base64 import b64encode
from contextlib import closing
import json
import sqlite3
from uuid import uuid4


class TestArchive:
    PAGE_SIZE = 24
    SESSION_RECORD_PAGE_SIZE = 128

    def __init__(self, path):
        self.path = path
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("PRAGMA journal_mode = WAL")
            db.execute("""CREATE TABLE IF NOT EXISTS test_records (
                sequence INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, metadata TEXT NOT NULL, jpeg BLOB NOT NULL
            )""")
            db.execute("""CREATE INDEX IF NOT EXISTS test_records_by_session
                ON test_records (json_extract(metadata, '$.session_id'), sequence)""")

    def record(self, metadata, jpeg):
        serialized = json.dumps(metadata, allow_nan=False, separators=(",", ":"))
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("INSERT INTO test_records (id, metadata, jpeg) VALUES (?, ?, ?)",
                       (uuid4().hex, serialized, jpeg))

    def page(self, before=None):
        with closing(sqlite3.connect(self.path)) as db:
            query = "SELECT sequence, id, metadata FROM test_records"
            params = ()
            if before is not None:
                query += " WHERE sequence < ?"
                params = (before,)
            rows = db.execute(query + " ORDER BY sequence DESC LIMIT ?", (*params, self.PAGE_SIZE + 1)).fetchall()
        visible = rows[:self.PAGE_SIZE]
        return {"records": [{**json.loads(metadata), "id": identity} for _, identity, metadata in visible],
                "next_before": visible[-1][0] if len(rows) > self.PAGE_SIZE else None}

    def sessions(self, before=None):
        with closing(sqlite3.connect(self.path)) as db:
            db.row_factory = sqlite3.Row
            rows = db.execute("""SELECT json_extract(metadata, '$.session_id') AS session_id,
                    min(json_extract(metadata, '$.board_id')) AS board_id,
                    min(json_extract(metadata, '$.captured_at_ms')) AS first_captured_at_ms,
                    max(json_extract(metadata, '$.captured_at_ms')) AS last_captured_at_ms,
                    count(*) AS photo_count,
                    count(json_extract(metadata, '$.location.latitude')) AS located_count,
                    max(sequence) AS last_sequence
                FROM test_records WHERE json_extract(metadata, '$.session_id') IS NOT NULL
                GROUP BY json_extract(metadata, '$.session_id')
                HAVING max(sequence) < ? ORDER BY last_sequence DESC LIMIT ?""",
                (before if before is not None else 2**63 - 1, self.PAGE_SIZE + 1)).fetchall()
        return {"sessions": [dict(row) for row in rows[:self.PAGE_SIZE]],
                "next_before": rows[self.PAGE_SIZE - 1]["last_sequence"] if len(rows) > self.PAGE_SIZE else None}

    def session_records(self, session_id, after=0, through=2**63 - 1):
        with closing(sqlite3.connect(self.path)) as db:
            rows = db.execute("""SELECT sequence, id, metadata FROM test_records
                WHERE json_extract(metadata, '$.session_id') = ? AND sequence > ? AND sequence <= ?
                ORDER BY sequence LIMIT ?""", (session_id, after, through, self.SESSION_RECORD_PAGE_SIZE + 1)).fetchall()
        visible = rows[:self.SESSION_RECORD_PAGE_SIZE]
        return {"records": [{**json.loads(metadata), "id": identity} for _, identity, metadata in visible],
                "next_after": visible[-1][0] if len(rows) > self.SESSION_RECORD_PAGE_SIZE else None}

    def session_photo_count(self, session_id):
        with closing(sqlite3.connect(self.path)) as db:
            return db.execute("""SELECT count(*) FROM test_records
                WHERE json_extract(metadata, '$.session_id') = ?""", (session_id,)).fetchone()[0]

    def session_photos(self, session_id, batch=16):
        """Yield (metadata, jpeg) for one session in capture order, a few photos at a time."""
        after = 0
        while True:
            with closing(sqlite3.connect(self.path)) as db:
                rows = db.execute("""SELECT sequence, id, metadata, jpeg FROM test_records
                    WHERE json_extract(metadata, '$.session_id') = ? AND sequence > ?
                    ORDER BY sequence LIMIT ?""", (session_id, after, batch)).fetchall()
            for sequence, identity, metadata, jpeg in rows:
                yield {**json.loads(metadata), "id": identity}, jpeg
                after = sequence
            if len(rows) < batch:
                return

    def get(self, identity):
        with closing(sqlite3.connect(self.path)) as db:
            row = db.execute("SELECT metadata, jpeg FROM test_records WHERE id = ?", (identity,)).fetchone()
        if row is None:
            return None
        metadata, jpeg = row
        return {**json.loads(metadata), "id": identity, "jpeg_base64": b64encode(jpeg).decode("ascii")}

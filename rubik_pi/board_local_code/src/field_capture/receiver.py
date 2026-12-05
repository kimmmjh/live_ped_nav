"""Store field observations behind the server's HTTPS reverse proxy."""

import argparse
from contextlib import closing
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sqlite3
import time

from .board import location_fix
from .http_api import ApiError, JsonHandler, valid_token


def validate_observation(body):
    def require(condition):
        if not condition:
            raise ApiError(422, "invalid_observation")

    require(type(body.get("version")) is int and body["version"] == 1)
    for key in ("id", "session_id"):
        value = body.get(key)
        require(isinstance(value, str) and re.fullmatch(r"[a-f0-9]{32}", value))
    board_id = body.get("board_id")
    require(isinstance(board_id, str) and 0 < len(board_id) <= 64)
    timestamp = body.get("captured_at_ms")
    require(type(timestamp) is int and 0 < timestamp < 10**14)
    yaw = body.get("camera_yaw_deg")
    require(type(yaw) in (int, float) and -180 <= yaw <= 180)
    location = body.get("location")
    require(isinstance(location, dict))
    location = location_fix(location)
    require(location["accuracy_m"] is not None)
    kind = body.get("kind")
    require(kind in ("classification", "capture_test"))
    observation = {key: body[key] for key in ("version", "id", "session_id", "board_id",
                                            "captured_at_ms", "camera_yaw_deg", "kind")}
    observation["location"] = location
    if kind == "capture_test":
        return observation

    model_version = body.get("model_version")
    require(isinstance(model_version, str) and 0 < len(model_version) <= 128)
    stage1 = body.get("stage1")
    verdict = body.get("verdict")
    require(stage1 in ("assessable", "unassessable") and verdict in ("passable", "blocked", "hold"))
    stage2 = body.get("stage2")
    require(stage2 is None or (stage1 == "assessable" and stage2 in ("passable", "blocked")))
    require(verdict == "hold" or verdict == stage2)
    score1 = body.get("stage1_score")
    require(type(score1) in (int, float) and 0 <= score1 <= 1)
    observation.update(model_version=model_version, stage1=stage1, stage1_score=score1, verdict=verdict)
    if stage2 is not None:
        score2 = body.get("stage2_score")
        require(type(score2) in (int, float) and 0 <= score2 <= 1)
        observation.update(stage2=stage2, stage2_score=score2)
    if verdict == "hold":
        reason = "unassessable" if stage1 == "unassessable" else "stage1_low_confidence" if stage2 is None else "stage2_low_confidence"
        require(body.get("reason") == reason)
        observation["reason"] = reason
    return observation


class Observations:
    def __init__(self, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("PRAGMA journal_mode = WAL")
            db.execute("""CREATE TABLE IF NOT EXISTS observations (
                id TEXT PRIMARY KEY, received_at_ms INTEGER NOT NULL, payload TEXT NOT NULL
            )""")

    def record(self, observation):
        identity = observation["id"]
        payload = json.dumps(observation, allow_nan=False, sort_keys=True, separators=(",", ":"))
        with closing(sqlite3.connect(self.path)) as db, db:
            result = db.execute("INSERT OR IGNORE INTO observations VALUES (?, ?, ?)",
                                (identity, time.time_ns() // 1_000_000, payload))
            if result.rowcount == 1:
                return True
            saved, = db.execute("SELECT payload FROM observations WHERE id = ?", (identity,)).fetchone()
            if saved != payload:
                raise ApiError(409, "observation_id_conflict")
            return False


def make_handler(store, token):
    class Handler(JsonHandler):
        def dispatch(self):
            self.authenticate(token)
            if self.command != "POST" or self.path != "/v1/observations":
                raise ApiError(404, "not_found")
            observation = validate_observation(self.read_json())
            try:
                created = store.record(observation)
            except sqlite3.OperationalError:
                raise ApiError(503, "storage_unavailable") from None
            self.respond(201 if created else 200, {"id": observation["id"]})

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8766)
    parser.add_argument("--database", type=Path, default=Path("field_observations.sqlite3"))
    args = parser.parse_args()
    token = os.environ.get("RUBIK_FIELD_UPLOAD_TOKEN", "")
    if not valid_token(token):
        parser.error("Set RUBIK_FIELD_UPLOAD_TOKEN (16–128 printable ASCII characters without spaces)")
    try:
        with ThreadingHTTPServer((args.host, args.port), make_handler(Observations(args.database), token)) as server:
            print(f"Field receiver listening on {args.host}:{server.server_port}", flush=True)
            server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()

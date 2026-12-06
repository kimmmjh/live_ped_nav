"""Control a RUBIK Pi 3 capture session and deliver its geotagged observations."""

import argparse
from collections import deque
from contextlib import closing
from http.server import ThreadingHTTPServer
import json
import logging
import math
import os
from pathlib import Path
import re
import sqlite3
from threading import Condition, Event, Lock, Thread
import time
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qs, urlparse
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import uuid4

from .http_api import ApiError, JsonHandler, valid_token
from .phone_models import BUNDLE_ID, PhoneModels
from .record_archive import TestArchive
from .session_video import SessionVideos
from .vision import CAMERA_MODES, CameraStream, encode_jpeg, load_model, open_preview_camera, preview_jpeg


def now_ms():
    return time.time_ns() // 1_000_000


def location_fix(body):
    def number(name, minimum, maximum, optional=False):
        value = body.get(name)
        if value is None and optional:
            return None
        if type(value) not in (int, float) or not minimum <= value <= maximum:
            raise ApiError(400, "invalid_location")
        return value

    timestamp = number("timestamp_ms", 1, 10**14)
    return {
        "timestamp_ms": round(timestamp),
        "latitude": number("latitude", -90, 90),
        "longitude": number("longitude", -180, 180),
        "accuracy_m": number("accuracy_m", 0, 100_000, optional=True),
        "speed_mps": number("speed_mps", 0, 200, optional=True),
        "heading_deg": number("heading_deg", 0, 360, optional=True),
    }


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Outbox:
    def __init__(self, path, url, token):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.path = path
        self.url = url
        self.token = token
        self.last_success_ms = None
        self.error = None
        self.wake = Event()
        self.stop = Event()
        self.http = build_opener(NoRedirect())
        with closing(sqlite3.connect(path)) as db, db:
            db.execute("PRAGMA journal_mode = WAL")
            db.execute("""CREATE TABLE IF NOT EXISTS outbox (
                id TEXT PRIMARY KEY, payload TEXT NOT NULL, failure TEXT
            )""")
        self.worker = Thread(target=self._deliver, daemon=True, name="upload")
        if url:
            self.worker.start()

    def enqueue(self, event):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.execute("INSERT INTO outbox (id, payload) VALUES (?, ?)",
                       (event["id"], json.dumps(event, allow_nan=False, separators=(",", ":"))))
        self.wake.set()

    def status(self):
        with closing(sqlite3.connect(self.path)) as db:
            total, failed = db.execute("SELECT count(*), count(failure) FROM outbox").fetchone()
        return {"configured": bool(self.url), "pending": total - failed, "failed": failed,
                "last_success_ms": self.last_success_ms, "error": self.error}

    def close(self):
        self.stop.set()
        self.wake.set()
        if self.worker.is_alive():
            self.worker.join(timeout=2)

    def _deliver(self):
        retry = 1
        while not self.stop.is_set():
            self.wake.clear()
            with closing(sqlite3.connect(self.path)) as db:
                row = db.execute("SELECT id, payload FROM outbox WHERE failure IS NULL ORDER BY rowid LIMIT 1").fetchone()
            if row is None:
                self.wake.wait(timeout=5)
                continue
            observation_id, payload = row
            request = Request(self.url, data=payload.encode(), headers={
                "Content-Type": "application/json", "Authorization": f"Bearer {self.token}",
            }, method="POST")
            try:
                with self.http.open(request, timeout=8) as response:
                    ack = json.loads(response.read(4096))
                if not isinstance(ack, dict) or ack.get("id") != observation_id:
                    raise ValueError("expected observation acknowledgement")
            except HTTPError as error:
                code = error.code
                error.close()
                self.error = f"http_{code}"
                if code in {400, 409, 413, 422}:
                    with closing(sqlite3.connect(self.path)) as db, db:
                        db.execute("UPDATE outbox SET failure = ? WHERE id = ?", (self.error, observation_id))
                    continue
            except (OSError, URLError, ValueError):
                self.error = "receiver_unavailable"
            else:
                with closing(sqlite3.connect(self.path)) as db, db:
                    db.execute("DELETE FROM outbox WHERE id = ?", (observation_id,))
                self.last_success_ms = now_ms()
                self.error = None
                retry = 1
                continue
            self.stop.wait(retry)
            retry = min(retry * 2, 30)


class StandbyPreview:
    """Live camera preview while no session runs.

    The camera stays open only while the phone keeps asking for frames, and a capture
    session takes the camera over through release().
    """

    IDLE_RELEASE_S = 3.0
    FRAME_INTERVAL_S = 0.12
    FIRST_FRAME_TIMEOUT_S = 4.0
    RETRY_AFTER_ERROR_S = 2.0

    def __init__(self, device, open_camera=open_preview_camera, encode=preview_jpeg):
        self.device = device
        self.open_camera = open_camera
        self.encode = encode
        self.cond = Condition()
        self.jpeg = None
        self.worker = None
        self.blocked = False
        self.last_request = 0.0
        self.error_at = None

    def get(self):
        with self.cond:
            self.last_request = time.monotonic()
            deadline = self.last_request + self.FIRST_FRAME_TIMEOUT_S
            while True:
                if self.blocked:
                    raise ApiError(404, "preview_unavailable")
                if self.jpeg is not None:
                    return self.jpeg
                if self.worker is None:
                    if self.error_at is not None and time.monotonic() - self.error_at < self.RETRY_AFTER_ERROR_S:
                        raise ApiError(503, "camera_unavailable")
                    self.worker = Thread(target=self._run, daemon=True, name="standby-preview")
                    self.worker.start()
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise ApiError(503, "camera_unavailable")
                self.cond.wait(remaining)

    def release(self):
        """Stop the stream and wait until the camera device is closed."""
        with self.cond:
            self.blocked = True
            worker = self.worker
            self.cond.notify_all()
        if worker:
            worker.join(timeout=5)

    def allow(self):
        with self.cond:
            self.blocked = False

    def _run(self):
        camera = None
        failed = False
        try:
            camera = self.open_camera(self.device)
            next_frame = 0.0
            while True:
                with self.cond:
                    if self.blocked or time.monotonic() - self.last_request > self.IDLE_RELEASE_S:
                        break
                # Grab every frame so the encoded one is current, but encode at the preview rate.
                if not camera.grab():
                    raise RuntimeError("Camera stopped returning frames")
                if time.monotonic() < next_frame:
                    continue
                next_frame = time.monotonic() + self.FRAME_INTERVAL_S
                ok, frame = camera.retrieve()
                if not ok:
                    raise RuntimeError("Cannot decode camera frame")
                jpeg = self.encode(frame)
                with self.cond:
                    self.jpeg = jpeg
                    self.cond.notify_all()
        except Exception:
            failed = True
            logging.exception("Standby preview error")
        finally:
            if camera is not None:
                camera.release()
            with self.cond:
                self.worker = None
                self.jpeg = None
                self.error_at = time.monotonic() if failed else None
                self.cond.notify_all()


class CaptureBoard:
    def __init__(self, config, outbox, capture=None, encode_preview=preview_jpeg,
                 model_loader=load_model, encode_photo=encode_jpeg, standby=None):
        self.config = config
        self.standby = standby or StandbyPreview(config.device, encode=encode_preview)
        self.outbox = outbox
        self.archive = TestArchive(outbox.path.with_name("field-tests.sqlite3"))
        self.capture_archive = TestArchive(outbox.path.with_name("field-captures.sqlite3"))
        self.videos = SessionVideos(outbox.path.with_name("session-videos"),
                                    {"capture": self.capture_archive, "test": self.archive})
        self.phone_models = PhoneModels(outbox.path.with_name("phone-models")) if getattr(config, "phone_model", False) else None
        # The default keeps the camera streaming for a session; tests pass a plain function.
        self.capture = capture or CameraStream()
        self.encode_preview = encode_preview
        self.encode_photo = encode_photo
        self.model_loader = model_loader
        self.model = None
        self.model_path = None
        self.lock = Lock()
        self.session = None
        self.test_mode = False
        self.camera_mode = "auto"
        self.worker = None
        self.stop_signal = None
        self.complete_requested = False
        self.observation_count = 0
        self.fixes = deque(maxlen=120)
        self.last_contact = 0.0
        self.error = None
        self.capture_archive_error = False
        self.last = None
        self.preview = None
        self.frame_count = 0

    def start(self, test_mode=False, initial_fix=None, camera_mode="auto"):
        if not isinstance(camera_mode, str) or camera_mode not in CAMERA_MODES:
            raise ApiError(400, "invalid_camera_mode")
        with self.lock:
            if self.session is not None:
                if self.stop_signal.is_set():
                    raise ApiError(409, "stopping")
                if self.test_mode != test_mode or self.camera_mode != camera_mode:
                    raise ApiError(409, "capture_mode_conflict")
                return self.session
            if self.phone_models:
                phase = self.phone_models.status()["phase"]
                if phase in {"receiving", "preparing"}:
                    raise ApiError(409, "phone_model_busy")
                if phase != "ready" and not self.config.model:
                    raise ApiError(409, "phone_model_required")
            self.session = uuid4().hex
            self.test_mode = test_mode
            self.camera_mode = camera_mode
            if hasattr(self.capture, "mode"):
                self.capture.mode = camera_mode  # read when the session opens the camera
            self.stop_signal = Event()
            self.complete_requested = False
            self.observation_count = 0
            self.fixes.clear()
            if initial_fix is not None and 0 <= now_ms() - initial_fix["timestamp_ms"] <= self.config.max_fix_age_ms:
                self.fixes.append(initial_fix)
            self.last_contact = time.monotonic()
            self.error = self.last = self.preview = None
            self.capture_archive_error = False
            self.frame_count = 0
            self.worker = Thread(target=self._capture, args=(self.session, self.stop_signal, test_mode),
                                 daemon=True, name="capture")
            self.worker.start()
            return self.session

    def stop(self, session):
        with self.lock:
            if self.session is None:
                return
            if self.session != session:
                raise ApiError(409, "session_changed")
            self.complete_requested = True
            self.stop_signal.set()

    def add_fix(self, body):
        fix = location_fix(body)
        with self.lock:
            if self.session is None or body.get("session_id") != self.session or self.stop_signal.is_set():
                raise ApiError(409, "session_changed")
            if abs(now_ms() - fix["timestamp_ms"]) > 30_000:
                raise ApiError(422, "location_time_out_of_range")
            self.fixes.append(fix)
            self.last_contact = time.monotonic()

    def status(self):
        with self.lock:
            state = "error" if self.error else "idle"
            if self.session:
                state = "stopping" if self.stop_signal.is_set() else "running" if self.preview else "starting"
            location = max(self.fixes, key=lambda fix: fix["timestamp_ms"], default=None)
            phone_model = self.phone_models.status() if self.phone_models else None
            status = {"version": 1, "board_id": self.config.board_id, "session_id": self.session,
                      "state": state, "camera_ready": state == "running",
                      "model_configured": bool(self.config.model or (phone_model and phone_model["phase"] == "ready")),
                      "test_records_supported": True, "test_sessions_supported": True,
                      "capture_sessions_supported": True, "capture_archive_error": self.capture_archive_error,
                      "standby_preview_supported": True, "session_videos_supported": True,
                      "test_mode": self.test_mode if self.session else None,
                      "camera_modes": sorted(CAMERA_MODES), "camera_mode": self.camera_mode if self.session else None,
                      "frames": self.frame_count, "last": self.last, "error": self.error, "server_time_ms": now_ms(),
                      "location": None if location is None else {"timestamp_ms": location["timestamp_ms"],
                                                                  "accuracy_m": location["accuracy_m"]}}
            if phone_model:
                status["phone_model"] = phone_model
        return {**status, "upload": self.outbox.status()}

    def _available_phone_installer(self, bundle_id):
        if self.phone_models is None:
            raise ApiError(404, "phone_model_disabled")
        if bundle_id != BUNDLE_ID:
            raise ApiError(409, "phone_model_version_mismatch")
        if self.session is not None:
            raise ApiError(409, "capture_in_progress")
        return self.phone_models

    def receive_phone_model(self, bundle_id, part, length, source):
        with self.lock:
            installer = self._available_phone_installer(bundle_id)
            needs_upload = installer.begin_part(part, length)
        if needs_upload:
            installer.receive(part, source)

    def prepare_phone_model(self, bundle_id):
        with self.lock:
            self._available_phone_installer(bundle_id).start_prepare()

    def request_video(self, kind, session_id):
        with self.lock:
            if self.session is not None:
                raise ApiError(409, "capture_in_progress")  # keep the CPU for the running capture
        return self.videos.request(kind, session_id)

    def get_preview(self):
        with self.lock:
            if self.session is not None:
                if self.preview is None:
                    raise ApiError(404, "preview_unavailable")
                return self.preview
        return self.standby.get()

    def close(self):
        with self.lock:
            if self.session:
                self.stop_signal.set()
            worker = self.worker
        if worker:
            worker.join(timeout=2)
        self.standby.release()

    def _capture(self, session, stop, test_mode):
        next_capture = 0.0
        # The idle preview holds the camera open; the session streams it until the session ends.
        try:
            self.standby.release()
            while not stop.is_set():
                with self.lock:
                    phone_remaining = self.last_contact + self.config.phone_timeout - time.monotonic()
                    if phone_remaining <= 0:
                        self.error = "phone_location_timeout"
                        break
                delay = next_capture - time.monotonic()
                if delay > 0:
                    stop.wait(min(delay, phone_remaining))
                    continue
                next_capture = time.monotonic() + self.config.interval
                try:
                    frame, (timestamp, fix) = self.capture(self.config.device, self._snapshot)
                except Exception:
                    logging.exception("Camera error")
                    with self.lock:
                        self.error = "camera_error"
                    break
                if stop.is_set():
                    break
                self._process_frame(session, timestamp, fix, frame, test_mode)
        except Exception:
            logging.exception("Capture processing error")
            with self.lock:
                self.error = "processing_error"
        finally:
            stop.set()
            close_camera = getattr(self.capture, "close", None)
            if close_camera:
                try:
                    close_camera()  # release the device before the idle preview may reopen it
                except Exception:
                    logging.exception("Could not close the capture camera")
            with self.lock:
                if (self.complete_requested and self.error is None and not test_mode
                        and getattr(self.config, "session_observations", False) and self.observation_count):
                    try:
                        self.outbox.enqueue({"version": 1, "id": uuid4().hex, "board_id": self.config.board_id,
                                             "session_id": session, "kind": "session_complete",
                                             "observation_count": self.observation_count, "completed_at_ms": now_ms()})
                    except (OSError, sqlite3.Error):
                        logging.exception("Could not seal the observation session")
                        self.error = "observation_storage_error"
                self.session = None
                self.preview = None
            self.standby.allow()

    def _snapshot(self):
        with self.lock:
            timestamp = now_ms()
            fix = max((fix for fix in self.fixes if fix["accuracy_m"] is not None
                       and fix["accuracy_m"] <= self.config.max_accuracy
                       and 0 <= timestamp - fix["timestamp_ms"] <= self.config.max_fix_age_ms),
                      key=lambda fix: fix["timestamp_ms"], default=None)
            return timestamp, fix

    def _process_frame(self, session, timestamp, fix, frame, test_mode):
        processing_start = time.perf_counter_ns()
        preview = self.encode_preview(frame)
        with self.lock:
            self.preview = preview
        photo = self.encode_photo(frame) if test_mode else None
        result = None
        decision_status = "processing_error"
        try:
            result = self._decide(frame)
            decision_status = "available" if result else "model_unconfigured"
        finally:
            metadata = {"board_id": self.config.board_id, "session_id": session,
                        "capture_kind": "test" if test_mode else "normal", "captured_at_ms": timestamp,
                        "location": fix, "decision_status": decision_status, "decision": result,
                        "processing_ms": round((time.perf_counter_ns() - processing_start) / 1_000_000, 1)}
            camera = getattr(self.capture, "settings", None)
            if camera:
                metadata["camera"] = camera
            if test_mode:
                self.archive.record(metadata, photo)
            else:
                try:
                    self.capture_archive.record(metadata, self.encode_photo(frame))
                except Exception:
                    # Full or unavailable photo storage must not suppress valid location observations.
                    with self.lock:
                        if not self.capture_archive_error:
                            logging.exception("Could not archive a field capture photo")
                        self.capture_archive_error = True
        if not test_mode and fix is not None and (result is not None or self.outbox.url):
            event = {"version": 1, "id": uuid4().hex, "board_id": self.config.board_id,
                     "session_id": session, "captured_at_ms": timestamp, "location": fix,
                     "camera_yaw_deg": self.config.camera_yaw_deg,
                     "kind": "classification" if result else "capture_test", **(result or {})}
            if getattr(self.config, "session_observations", False):
                event["sequence"] = self.observation_count + 1
            self.outbox.enqueue(event)
            self.observation_count += 1
        with self.lock:
            self.frame_count += 1
            self.last = {"captured_at_ms": timestamp, "location_matched": fix is not None,
                         "verdict": result["verdict"] if result else None}

    def _decide(self, frame):
        path = self.config.model
        if self.phone_models and self.phone_models.status()["phase"] == "ready":
            path = self.phone_models.config_path
        if path != self.model_path:
            close = getattr(self.model, "close", None)
            if close:
                close()  # a replaced cascade releases its worker threads
            self.model = self.model_loader(path) if path else None
            self.model_path = path
        return self.model.predict(frame) if self.model else None


def archive_cursor(query, key, default=None):
    values = query.get(key)
    if values is None:
        return default
    if (len(values) != 1 or not re.fullmatch(r"[1-9][0-9]{0,15}", values[0])
            or int(values[0]) > 2**53 - 1):
        raise ApiError(400, "invalid_cursor")
    return int(values[0])


def make_handler(board, token):
    class Handler(JsonHandler):
        def dispatch(self):
            self.authenticate(token)
            path = urlparse(self.path)
            archive = board.capture_archive if path.path.startswith("/v1/capture-") else board.archive
            if self.command == "GET" and self.path == "/v1/status":
                self.respond(200, board.status())
            elif self.command == "GET" and self.path == "/v1/preview":
                self.respond(200, board.get_preview(), "image/jpeg")
            elif self.command == "GET" and path.path == "/v1/test-records":
                cursor = archive_cursor(parse_qs(path.query, keep_blank_values=True), "before")
                self.respond(200, board.archive.page(before=cursor))
            elif self.command == "GET" and path.path in {"/v1/test-sessions", "/v1/capture-sessions"}:
                cursor = archive_cursor(parse_qs(path.query, keep_blank_values=True), "before")
                self.respond(200, archive.sessions(before=cursor))
            elif self.command == "GET" and re.fullmatch(r"/v1/(?:test|capture)-sessions/[0-9a-f]{32}/records", path.path):
                query = parse_qs(path.query, keep_blank_values=True)
                after = archive_cursor(query, "after", 0)
                through = archive_cursor(query, "through")
                if through is None:
                    raise ApiError(400, "missing_session_boundary")
                self.respond(200, archive.session_records(path.path.split("/")[3], after, through))
            elif self.command == "GET" and re.fullmatch(r"/v1/(?:test|capture)-records/[0-9a-f]{32}", self.path):
                record = archive.get(self.path.rsplit("/", 1)[1])
                if record is None:
                    raise ApiError(404, "test_record_not_found")
                self.respond(200, record)
            elif video := re.fullmatch(r"/v1/(capture|test)-sessions/([0-9a-f]{32})/video(?:/(clean|overlay)\.mp4)?", path.path):
                kind, session_id, variant = video.groups()
                if variant and self.command == "GET":
                    self.respond_file(board.videos.file(kind, session_id, variant), "video/mp4",
                                      f"rubik-{kind}-{session_id}-{variant}.mp4")
                elif variant:
                    raise ApiError(404, "not_found")
                elif self.command == "POST":
                    self.read_json()
                    self.respond(202, board.request_video(kind, session_id))
                else:
                    self.respond(200, board.videos.status(kind, session_id))
            elif self.command == "POST" and re.fullmatch(r"/v1/phone-model/[a-z0-9_]+/(part[12]|prepare)", self.path):
                _, _, _, bundle_id, action = self.path.split("/")
                if action == "prepare":
                    self.read_json()
                    board.prepare_phone_model(bundle_id)
                    self.respond(202, {"accepted": True})
                else:
                    lengths = self.headers.get_all("Content-Length") or []
                    if (self.headers.get_content_type() != "application/octet-stream" or self.headers.get("Transfer-Encoding")
                            or len(lengths) != 1 or not re.fullmatch(r"[0-9]{1,10}", lengths[0])):
                        raise ApiError(400, "invalid_model_part")
                    board.receive_phone_model(bundle_id, int(action[-1]), int(lengths[0]), self.rfile)
                    self.respond(200, {"received": True})
            elif self.command == "POST" and self.path == "/v1/session/start":
                body = self.read_json()
                test_mode = body.get("test_mode", False)
                if type(test_mode) is not bool:
                    raise ApiError(400, "invalid_capture_mode")
                initial = body.get("initial_location")
                if initial is not None and not isinstance(initial, dict):
                    raise ApiError(400, "invalid_location")
                fix = location_fix(initial) if initial is not None else None
                camera_mode = body.get("camera_mode", "auto")
                self.respond(200, {"session_id": board.start(test_mode, fix, camera_mode), "test_mode": test_mode,
                                   "camera_mode": camera_mode})
            elif self.command == "POST" and self.path == "/v1/session/stop":
                session = self.read_json().get("session_id")
                board.stop(session)
                self.respond(200, {"stopping": True})
            elif self.command == "POST" and self.path == "/v1/location":
                board.add_fix(self.read_json())
                self.respond(200, {"accepted": True})
            else:
                raise ApiError(404, "not_found")

    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--board-id", required=True)
    parser.add_argument("--device", default="/dev/video0")
    parser.add_argument("--database", type=Path, default=Path("field_outbox.sqlite3"))
    parser.add_argument("--model", type=Path, help="JSON model configuration. Omit for camera-only setup.")
    parser.add_argument("--phone-model", action="store_true", help="Accept the pinned bundled model from the operator's phone.")
    parser.add_argument("--interval", type=float, default=0.0, help="Optional minimum seconds between capture starts")
    parser.add_argument("--phone-timeout", type=float, default=45.0)
    parser.add_argument("--max-accuracy", type=float, default=25.0)
    parser.add_argument("--max-fix-age-ms", type=int, default=3000)
    parser.add_argument("--camera-yaw-deg", type=float, required=True, help="Clockwise offset from direction of travel")
    parser.add_argument("--receiver", help="Full /v1/observations URL")
    parser.add_argument("--session-observations", action="store_true", help="Send numbered events and a completion marker to a compatible receiver")
    config = parser.parse_args()
    token = os.environ.get("RUBIK_FIELD_CONTROL_TOKEN", "")
    upload_token = os.environ.get("RUBIK_FIELD_UPLOAD_TOKEN", "")
    if not valid_token(token) or (config.receiver and (not valid_token(upload_token) or upload_token == token)):
        parser.error("Set a control token and, for uploads, a separate upload token (16–128 printable ASCII characters without spaces)")
    if not 0 < len(config.board_id) <= 64:
        parser.error("board-id must be at most 64 characters")
    if (not math.isfinite(config.interval) or config.interval < 0
            or any(not math.isfinite(value) or value <= 0 for value in
                   (config.max_accuracy, config.max_fix_age_ms, config.phone_timeout))
            or not -180 <= config.camera_yaw_deg <= 180):
        parser.error("Invalid interval, timeout, accuracy, or camera yaw")
    if config.receiver:
        url = urlparse(config.receiver)
        # Plain HTTP is allowed: the project server is reached directly by IP (upload token still required).
        if not url.hostname or url.username or url.password or url.fragment or url.scheme not in ("http", "https"):
            parser.error("The receiver must be an http(s) URL without credentials")
    if config.session_observations and (not config.receiver or url.path != "/v1/observations" or url.query):
        parser.error("Session observations require a receiver URL ending in /v1/observations")
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    outbox = Outbox(config.database, config.receiver, upload_token)
    board = CaptureBoard(config, outbox)
    try:
        with ThreadingHTTPServer((config.host, config.port), make_handler(board, token)) as server:
            logging.info("Field board %s listening on port %s", config.board_id, server.server_port)
            server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        board.close()
        outbox.close()


if __name__ == "__main__":
    main()

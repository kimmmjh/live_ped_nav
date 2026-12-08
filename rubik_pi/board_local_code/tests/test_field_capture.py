import argparse
from base64 import b64decode
from contextlib import closing, contextmanager
from email.message import Message
from http.server import ThreadingHTTPServer
from hashlib import sha256
from io import BytesIO
import json
import os
from pathlib import Path
import sqlite3
import tarfile
from tempfile import TemporaryDirectory
from threading import Event, Thread
import time
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from src.field_capture.board import CaptureBoard, Outbox, StandbyPreview, make_handler, now_ms
from src.field_capture import phone_models
from src.field_capture.record_archive import TestArchive
from src.field_capture import session_video
from src.field_capture.session_video import SessionVideos, build_videos, frame_schedule, verdict_text
from src.field_capture.receiver import Observations, make_handler as make_receiver
from src.field_capture.vision import CameraStream, ExposureTuner, ShutterTuner, V4l2Controls, WalkwayModel

# The Mix35 package stays next to the datasets (E:/Univ/sw-project/Rubik_Pi_3); override with RUBIK_MIX35_MODEL.
MIX35_MODEL = Path(os.environ.get("RUBIK_MIX35_MODEL") or
                   Path(__file__).resolve().parents[4] / "Rubik_Pi_3" / "Rubik_Pi_3_Mix35_Final" / "model")


CONTROL_TOKEN = "board-control-test-token"
UPLOAD_TOKEN = "receiver-test-token"


@contextmanager
def serve(handler):
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        worker = Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        worker.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}"
        finally:
            server.shutdown()
            worker.join()


def call(base, path, body=None, token=CONTROL_TOKEN):
    request = Request(f"{base}/v1/{path}", data=json.dumps(body).encode() if body is not None else None,
                      headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})
    with urlopen(request, timeout=5) as response:
        data = response.read()
        return response.status, json.loads(data) if response.headers.get_content_type() == "application/json" else data


def capture(_device, snapshot):
    time.sleep(0.02)
    return b"test-frame", snapshot()


class StubModel:
    def predict(self, _frame):
        return {"model_version": "test", "stage1": "assessable", "stage1_score": 0.91,
                "stage2": "blocked", "stage2_score": 0.87, "verdict": "blocked"}


class FieldCaptureTest(unittest.TestCase):
    def wait_until(self, predicate):
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            value = predicate()
            if value:
                return value
            time.sleep(0.01)
        self.fail("Timed out waiting for field capture")

    def test_only_explicit_stop_seals_numbered_observations(self):
        for explicit_stop, test_mode in ((True, False), (False, False), (True, True)):
            with self.subTest(explicit_stop=explicit_stop, test_mode=test_mode), TemporaryDirectory() as temp:
                outbox = Outbox(Path(temp) / "outbox.sqlite3", None, None)
                config = argparse.Namespace(board_id="test-board", device="fake", interval=0.02,
                                            model=Path("unused.json"), phone_timeout=10, max_accuracy=25,
                                            max_fix_age_ms=3000, camera_yaw_deg=90, session_observations=True)
                board = CaptureBoard(config, outbox, capture=capture, encode_preview=lambda _: b"preview",
                                     model_loader=lambda _: StubModel(), encode_photo=lambda _: b"photo")
                try:
                    fix = {"timestamp_ms": now_ms(), "latitude": 37.5, "longitude": 127.0, "accuracy_m": 2}
                    session = board.start(test_mode=test_mode, initial_fix=fix)
                    self.wait_until(lambda: board.status()["frames"] >= 2)
                    if explicit_stop:
                        board.stop(session)
                    board.close()
                    with closing(sqlite3.connect(outbox.path)) as db:
                        sent = [json.loads(row[0]) for row in db.execute("SELECT payload FROM outbox ORDER BY rowid")]
                    if test_mode:
                        self.assertEqual(sent, [])
                    else:
                        observations = [row for row in sent if row["kind"] == "classification"]
                        markers = [row for row in sent if row["kind"] == "session_complete"]
                        self.assertGreaterEqual(len(observations), 2)
                        self.assertEqual([row["sequence"] for row in observations], list(range(1, len(observations) + 1)))
                        self.assertEqual(len(markers), int(explicit_stop))
                        if explicit_stop:
                            self.assertEqual(markers[0], sent[-1])
                            self.assertEqual(markers[0]["observation_count"], len(observations))
                            self.assertEqual(markers[0]["session_id"], session)
                finally:
                    board.close()
                    outbox.close()

    def test_idle_live_preview_holds_camera_only_while_watched_and_yields_to_capture(self):
        class FakeCamera:
            def __init__(self):
                self.frames = 0
                self.released = False

            def grab(self):
                time.sleep(0.005)
                self.frames += 1
                return True

            def retrieve(self):
                return True, f"frame-{self.frames}".encode()

            def release(self):
                self.released = True

        cameras = []

        def open_camera(_device):
            cameras.append(FakeCamera())
            return cameras[-1]

        standby = StandbyPreview("fake", open_camera=open_camera, encode=lambda frame: b"live:" + frame)
        standby.IDLE_RELEASE_S = 0.2
        standby.FRAME_INTERVAL_S = 0.01
        with TemporaryDirectory() as temp:
            outbox = Outbox(Path(temp) / "outbox.sqlite3", None, None)
            config = argparse.Namespace(board_id="test-board", device="fake", interval=0.05,
                                        model=Path("unused.json"), phone_timeout=10, max_accuracy=25,
                                        max_fix_age_ms=3000, camera_yaw_deg=90)
            board = CaptureBoard(config, outbox, capture=capture, encode_preview=lambda data: data,
                                 model_loader=lambda _: StubModel(), encode_photo=lambda data: data, standby=standby)
            try:
                with serve(make_handler(board, CONTROL_TOKEN)) as base:
                    self.assertTrue(call(base, "status")[1]["standby_preview_supported"])
                    status, first = call(base, "preview")
                    self.assertEqual(status, 200)
                    self.assertTrue(first.startswith(b"live:frame-"))
                    later = self.wait_until(lambda: (frame := call(base, "preview")[1]) != first and frame)
                    self.assertTrue(later.startswith(b"live:frame-"))
                    self.assertEqual(len(cameras), 1, "Polling reuses the open camera")
                    # Nobody watching: the camera is released.
                    self.wait_until(lambda: cameras[0].released)
                    call(base, "preview")
                    self.assertEqual(len(cameras), 2)
                    # A capture session takes the camera over and serves its own frames.
                    started = call(base, "session/start", {})[1]
                    self.wait_until(lambda: cameras[1].released)
                    self.wait_until(lambda: board.status()["frames"])
                    self.assertEqual(call(base, "preview"), (200, b"test-frame"))
                    self.assertEqual(len(cameras), 2)
                    call(base, "session/stop", {"session_id": started["session_id"]})
                    self.wait_until(lambda: board.status()["state"] == "idle")
                    self.assertTrue(call(base, "preview")[1].startswith(b"live:frame-"))
                    self.assertEqual(len(cameras), 3)
            finally:
                board.close()
                outbox.close()
        self.assertTrue(all(camera.released for camera in cameras))

    def test_exposure_tuner_brightens_dark_scenes_and_returns_in_daylight(self):
        import numpy as np

        class Controls:
            def __init__(self):
                self.values = {}

            def set(self, control, value):
                self.values[control] = value

        controls = Controls()
        tuner = ExposureTuner(controls)
        self.assertEqual(controls.values, {V4l2Controls.BRIGHTNESS: 128, V4l2Controls.BACKLIGHT_COMPENSATION: 0})
        dark = np.full((1080, 1920, 3), 40, dtype=np.uint8)
        dark[:300] = 250  # bright sky must not hide a dark sidewalk
        for _ in range(10):
            tuner.update(dark)
        self.assertEqual(tuner.settings()["brightness"], 192)
        self.assertEqual(controls.values[V4l2Controls.BACKLIGHT_COMPENSATION], 1)
        normal = np.full((1080, 1920, 3), 120, dtype=np.uint8)
        tuner.update(normal)
        self.assertEqual(tuner.settings()["brightness"], 192, "A settled scene keeps its level")
        bright = np.full((1080, 1920, 3), 200, dtype=np.uint8)
        for _ in range(10):
            tuner.update(bright)
        self.assertEqual(controls.values, {V4l2Controls.BRIGHTNESS: 128, V4l2Controls.BACKLIGHT_COMPENSATION: 0})
        tuner.update(dark)
        tuner.reset()
        self.assertEqual(controls.values[V4l2Controls.BRIGHTNESS], 128)

    def test_vehicle_shutter_keeps_exposure_short_and_uses_gain_first(self):
        import numpy as np

        class Controls:
            def __init__(self):
                self.values = {}
                self.order = []

            def set(self, control, value):
                if control == V4l2Controls.EXPOSURE_ABSOLUTE and self.values.get(V4l2Controls.AUTO_EXPOSURE) != 1:
                    raise PermissionError("exposure is read-only under auto exposure")
                self.values[control] = value
                self.order.append(control)

        controls = Controls()
        tuner = ShutterTuner(controls)
        values = controls.values
        self.assertEqual((values[V4l2Controls.AUTO_EXPOSURE], values[V4l2Controls.FOCUS_AUTO], values[V4l2Controls.FOCUS_ABSOLUTE]), (1, 0, 0))
        self.assertEqual(tuner.settings()["exposure_ms"], 2.0)
        dim = np.full((1080, 1920, 3), 60, dtype=np.uint8)
        for _ in range(4):
            tuner.update(dim)
        self.assertEqual(tuner.settings()["exposure_ms"], 2.0, "Moderate darkness raises gain, not exposure")
        self.assertGreater(tuner.settings()["gain"], 128)
        dark = np.full((1080, 1920, 3), 10, dtype=np.uint8)
        for _ in range(20):
            tuner.update(dark)
        self.assertEqual((tuner.settings()["exposure_ms"], tuner.settings()["gain"]), (10.0, 255), "Exposure is capped at 10 ms")
        bright = np.full((1080, 1920, 3), 250, dtype=np.uint8)
        for _ in range(20):
            tuner.update(bright)
        self.assertEqual((tuner.settings()["exposure_ms"], tuner.settings()["gain"]), (0.3, 0))
        tuner.reset()
        self.assertEqual((values[V4l2Controls.AUTO_EXPOSURE], values[V4l2Controls.FOCUS_AUTO], values[V4l2Controls.GAIN]), (3, 1, 0))

    def test_session_start_validates_and_passes_the_camera_mode(self):
        class Stream:
            mode = "auto"
            settings = None

            def __call__(self, _device, snapshot):
                time.sleep(0.02)
                self.settings = {"mode": self.mode}
                return b"frame", snapshot()

        stream = Stream()
        with TemporaryDirectory() as temp:
            outbox = Outbox(Path(temp) / "outbox.sqlite3", None, None)
            config = argparse.Namespace(board_id="test-board", device="fake", interval=0.05,
                                        model=Path("unused.json"), phone_timeout=10, max_accuracy=25,
                                        max_fix_age_ms=3000, camera_yaw_deg=90)
            board = CaptureBoard(config, outbox, capture=stream, encode_preview=lambda data: data,
                                 model_loader=lambda _: StubModel(), encode_photo=lambda _: b"jpeg")
            try:
                with serve(make_handler(board, CONTROL_TOKEN)) as base:
                    self.assertEqual(call(base, "status")[1]["camera_modes"], ["auto", "vehicle"])
                    for bad in ("sport", ["vehicle"]):
                        with self.assertRaises(HTTPError) as invalid:
                            call(base, "session/start", {"camera_mode": bad})
                        self.assertEqual(invalid.exception.code, 400)
                    started = call(base, "session/start", {"test_mode": True, "camera_mode": "vehicle"})[1]
                    self.assertEqual(started["camera_mode"], "vehicle")
                    self.assertEqual(call(base, "status")[1]["camera_mode"], "vehicle")
                    with self.assertRaises(HTTPError) as conflict:
                        call(base, "session/start", {"test_mode": True})
                    self.assertEqual(conflict.exception.code, 409)
                    self.wait_until(lambda: board.status()["frames"])
                    call(base, "session/stop", {"session_id": started["session_id"]})
                    self.wait_until(lambda: board.status()["state"] == "idle")
                    record = call(base, "test-records")[1]["records"][-1]
                    self.assertEqual(record["camera"], {"mode": "vehicle"})
            finally:
                board.close()
                outbox.close()

    def test_camera_stream_stays_open_and_returns_a_frame_captured_after_the_call(self):
        import numpy as np

        now = [0.0]

        class Camera:
            def __init__(self):
                self.queued = 0  # frames already waiting in the driver
                self.frames = 0
                self.released = False

            def grab(self):
                if self.queued:
                    self.queued -= 1
                else:
                    now[0] += 0.033  # wait for the next frame
                self.frames += 1
                return True

            def retrieve(self):
                return True, np.full((1080, 1920, 3), self.frames % 256, dtype=np.uint8)

            def release(self):
                self.released = True

        class Controls:
            closed = False

            def __init__(self, _device):
                pass

            def set(self, control, value):
                pass

            def close(self):
                Controls.closed = True

        opened = []

        def open_camera(_device):
            opened.append(Camera())
            return opened[-1]

        stream = CameraStream(open_camera=open_camera, controls=Controls, clock=lambda: now[0])
        frame, context = stream("fake", lambda: ("ctx", now[0]))
        self.assertGreaterEqual(opened[0].frames, round(CameraStream.WARM_UP_S / 0.033), "Auto exposure warms up first")
        self.assertEqual(stream.settings["brightness"], 128, "Settings recorded are those used for the frame")
        opened[0].queued = 5  # frames buffered while the model ran
        before = opened[0].frames
        frame, context = stream("fake", lambda: ("ctx", now[0]))
        self.assertEqual(opened[0].frames - before, 6, "Queued frames are drained and a new one is awaited")
        self.assertEqual(int(frame[0, 0, 0]), opened[0].frames % 256)
        self.assertEqual(stream.settings["brightness"], 144, "The dark fake frame raised the next level")
        self.assertEqual(len(opened), 1, "The camera stays open between captures")
        stream.close()
        self.assertTrue(opened[0].released and Controls.closed)

    def test_idle_live_preview_reports_camera_failure_without_retrying_every_poll(self):
        attempts = []

        def broken(_device):
            attempts.append(1)
            raise RuntimeError("no camera")

        standby = StandbyPreview("fake", open_camera=broken, encode=lambda frame: frame)
        for _ in range(3):
            with self.assertRaises(Exception) as failure:
                standby.get()
            self.assertEqual(failure.exception.status, 503)
        self.assertEqual(len(attempts), 1)

    def test_phone_model_delivery_survives_restart_and_preparation_retry(self):
        archive = BytesIO()
        with tarfile.open(fileobj=archive, mode="w:gz") as bundle:
            for name in phone_models.FILES:
                content = b"{}" if name.endswith(".json") else name.encode()
                entry = tarfile.TarInfo(f"{phone_models.BUNDLE_ID}/{name}")
                entry.size = len(content)
                bundle.addfile(entry, BytesIO(content))
        content = archive.getvalue()
        midpoint = len(content) // 2
        parts = {1: content[:midpoint], 2: content[midpoint:]}
        pinned = {part: (len(data), sha256(data).hexdigest()) for part, data in parts.items()}
        route = f"phone-model/{phone_models.BUNDLE_ID}"

        def request(board, path, body, token=CONTROL_TOKEN):
            is_file = isinstance(body, bytes)
            data = body if is_file else json.dumps(body).encode()
            handler = object.__new__(make_handler(board, CONTROL_TOKEN))
            handler.command, handler.path = "POST", f"/v1/{path}"
            handler.headers = Message()
            handler.headers["Authorization"] = f"Bearer {token}"
            handler.headers["Content-Type"] = "application/octet-stream" if is_file else "application/json"
            handler.headers["Content-Length"] = str(len(data))
            handler.rfile = BytesIO(data)
            response = []
            handler.respond = lambda status, payload: response.append((status, payload))
            handler._dispatch()
            return response[0]

        loaded = []

        def load(path):
            loaded.append(path)
            return StubModel()

        config = argparse.Namespace(board_id="test-board", device="fake", interval=0.05,
                                    model=None, phone_model=True, phone_timeout=10,
                                    max_accuracy=25, max_fix_age_ms=3000, camera_yaw_deg=90)
        with TemporaryDirectory() as temp, patch.object(phone_models, "PARTS", pinned), \
                patch.object(phone_models, "BUNDLE_SHA256", sha256(content).hexdigest()):
            outbox = Outbox(Path(temp) / "outbox.sqlite3", None, None)
            first = CaptureBoard(config, outbox)
            try:
                self.assertEqual(request(first, f"{route}/part1", parts[1], "wrong-key")[0], 401)
                self.assertEqual(request(first, f"{route}/prepare", {})[0], 409)
                self.assertEqual(request(first, "session/start", {"test_mode": True})[0], 409)
                self.assertEqual(request(first, f"{route}/part1", b"!" + parts[1][1:])[0], 422)
                self.assertEqual(first.status()["phone_model"]["received"], [])
                self.assertEqual(request(first, f"{route}/part1", parts[1])[0], 200)
            finally:
                first.close()

            board = CaptureBoard(config, outbox, capture=capture, encode_preview=lambda data: data,
                                 encode_photo=lambda data: data, model_loader=load)
            attempts = []

            def prepare(tree):
                attempts.append(tree)
                if len(attempts) == 1:
                    raise RuntimeError("test QNN preparation failure")
                self.assertEqual({p.relative_to(tree).as_posix() for p in tree.rglob("*") if p.is_file()},
                                 phone_models.FILES)
                (tree / phone_models.CONFIG_NAME).write_text("{}", encoding="utf-8")

            board.phone_models.prepare = prepare
            try:
                self.assertEqual(board.status()["phone_model"]["received"], [1])
                self.assertEqual(request(board, f"{route}/part2", parts[2])[0], 200)
                with self.assertLogs(level="ERROR"):
                    self.assertEqual(request(board, f"{route}/prepare", {})[0], 202)
                    self.wait_until(lambda: board.status()["phone_model"]["phase"] == "error")
                self.assertFalse(board.status()["model_configured"])
                self.assertEqual(board.status()["phone_model"]["received"], [1, 2])
                self.assertEqual(request(board, f"{route}/prepare", {})[0], 202)
                self.wait_until(lambda: board.status()["phone_model"]["phase"] == "ready")
                self.assertTrue(board.status()["model_configured"])
                session = request(board, "session/start", {"test_mode": True})[1]["session_id"]
                self.wait_until(lambda: board.status()["frames"])
                self.assertEqual(loaded, [board.phone_models.config_path])
                self.assertEqual(board.status()["last"]["verdict"], "blocked")
                request(board, "session/stop", {"session_id": session})
                self.assertEqual(CaptureBoard(config, outbox).status()["phone_model"]["phase"], "ready")
            finally:
                board.close()
                outbox.close()

    @unittest.skipUnless((MIX35_MODEL / "cascade.json").is_file(), "Mix35 package not present")
    def test_cascade_matches_package_reference_and_bundle_preparation(self):
        import importlib.util
        import numpy as np
        from PIL import Image
        from src.field_capture.vision import CascadeModel, load_model

        spec = importlib.util.spec_from_file_location("mix35_inference", MIX35_MODEL / "inference.py")
        reference = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(reference)
        expected = reference.Runtime(MIX35_MODEL / "cascade.json")
        model = load_model(MIX35_MODEL / "cascade.json")
        try:
            self.assertIsInstance(model, CascadeModel)
            frames = list(reference.synthetic())
            rng = np.random.default_rng(7)
            for index in range(3):  # smooth gradients reach the passage stage more often than noise
                y, x = np.mgrid[0:1080, 0:1920]
                rgb = np.stack([(x * (index + 1) // 15) % 256, (y // 5) % 256, rng.integers(60, 200, (1080, 1920))], -1)
                stream = BytesIO()
                Image.fromarray(rgb.astype(np.uint8)).save(stream, format="JPEG", quality=90)
                frames.append(stream.getvalue())
            for raw in frames:
                label, gate, passage, _, _ = expected.run(raw)
                with Image.open(BytesIO(raw)) as image:
                    bgr = np.ascontiguousarray(np.asarray(image.convert("RGB"))[:, :, ::-1])
                result = model.predict(bgr)
                self.assertEqual(result["verdict"], {"unassessable": "hold"}.get(label, label))
                self.assertAlmostEqual(result["gate_margin"], gate, places=5)
                self.assertTrue(0.5 <= result["stage1_score"] <= 1)
                if passage is None:
                    self.assertEqual((result["stage1"], result["reason"]), ("unassessable", "unassessable"))
                else:
                    self.assertAlmostEqual(result["passage_margin"], passage, places=5)
                    self.assertEqual(result["stage2"], label)
                    self.assertTrue(0.5 <= result["stage2_score"] <= 1)
        finally:
            model.close()
            expected.close()

        # The shipped bundle is the NPU4 package, which needs the board's HTP; check the same steps on Mix35 (CPU).
        mix35_files = {"SHA256SUMS", "cascade.json"} | {component["file"] for component in expected.config["models"]}
        with TemporaryDirectory() as temp, patch.object(phone_models, "FILES", mix35_files):
            tree = Path(temp)
            sums = []
            for name in phone_models.FILES - {"SHA256SUMS"}:
                data = (MIX35_MODEL / name).read_bytes()
                (tree / name).write_bytes(data)
                sums.append(f"{sha256(data).hexdigest()}  {name}\n")
            (tree / "SHA256SUMS").write_text("".join(sorted(sums)), encoding="utf-8")
            phone_models.prepare_cascade_bundle(tree)
            (tree / "cascade.json").write_bytes((tree / "cascade.json").read_bytes() + b" ")
            with self.assertRaises(ValueError):
                phone_models.prepare_cascade_bundle(tree)

    def test_board_rejects_stale_location_then_uploads_matching_observation(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            sink = Observations(root / "server.sqlite3")
            with serve(make_receiver(sink, UPLOAD_TOKEN)) as receiver:
                outbox = Outbox(root / "outbox.sqlite3", f"{receiver}/v1/observations", UPLOAD_TOKEN)
                config = argparse.Namespace(board_id="test-board", device="fake", interval=0.02,
                                            model=Path("unused.json"), phone_timeout=10, max_accuracy=25,
                                            max_fix_age_ms=3000, camera_yaw_deg=90)
                board = CaptureBoard(config, outbox, capture=capture, encode_preview=lambda data: data,
                                     model_loader=lambda _: StubModel(), encode_photo=lambda _: b"field-jpeg")
                try:
                    with serve(make_handler(board, CONTROL_TOKEN)) as base:
                        with self.assertRaises(HTTPError) as denied:
                            call(base, "status", token="wrong")
                        self.assertEqual(denied.exception.code, 401)
                        session = call(base, "session/start", {})[1]["session_id"]
                        self.assertEqual(call(base, "session/start", {})[1]["session_id"], session)
                        self.wait_until(lambda: board.status()["camera_ready"])
                        self.assertEqual(call(base, "preview"), (200, b"test-frame"))
                        fix = {"session_id": session, "timestamp_ms": now_ms() - 10_000,
                               "latitude": 37.5, "longitude": 127.0, "accuracy_m": 5}
                        call(base, "location", fix)
                        count = board.status()["frames"]
                        self.wait_until(lambda: board.status()["frames"] > count + 1)
                        self.assertFalse(board.status()["last"]["location_matched"])
                        self.assertIsNone(outbox.last_success_ms)
                        fix["timestamp_ms"] = now_ms()
                        call(base, "location", fix)
                        self.wait_until(lambda: outbox.last_success_ms)
                        call(base, "session/stop", {"session_id": session})
                        self.wait_until(lambda: board.status()["state"] == "idle")
                        self.assertEqual(call(base, "test-records")[1]["records"], [])
                        archive_session, = call(base, "capture-sessions")[1]["sessions"]
                        self.assertEqual(archive_session["session_id"], session)
                        through = archive_session["last_sequence"]
                        records = call(base, f"capture-sessions/{session}/records?through={through}")[1]["records"]
                        self.assertTrue(any(record["location"] is None for record in records))
                        located = next(record for record in records if record["location"] is not None)
                        self.assertEqual(located["decision"]["verdict"], "blocked")
                        self.assertEqual(located["capture_kind"], "normal")
                        self.assertEqual(b64decode(call(base, f"capture-records/{located['id']}")[1]["jpeg_base64"]), b"field-jpeg")
                        with self.assertRaises(HTTPError) as other_archive:
                            call(base, f"test-records/{located['id']}")
                        self.assertEqual(other_archive.exception.code, 404)
                        with self.assertRaises(HTTPError) as old_session:
                            call(base, "location", fix)
                        self.assertEqual(old_session.exception.code, 409)
                    with closing(sqlite3.connect(sink.path)) as db:
                        saved = json.loads(db.execute("SELECT payload FROM observations ORDER BY rowid LIMIT 1").fetchone()[0])
                    self.assertEqual(saved["location"]["timestamp_ms"], fix["timestamp_ms"])
                    self.assertEqual(saved["verdict"], "blocked")
                    self.assertEqual(call(receiver, "observations", saved, UPLOAD_TOKEN), (200, {"id": saved["id"]}))
                    saved["board_id"] = "different-board"
                    with self.assertRaises(HTTPError) as conflict:
                        call(receiver, "observations", saved, UPLOAD_TOKEN)
                    self.assertEqual(conflict.exception.code, 409)
                finally:
                    board.close()
                    outbox.close()

    def test_photo_storage_failure_does_not_drop_upload_observation(self):
        with TemporaryDirectory() as temp:
            outbox = Outbox(Path(temp) / "outbox.sqlite3", None, None)
            config = argparse.Namespace(board_id="test-board", device="fake", model=Path("unused.json"),
                                        camera_yaw_deg=90, session_observations=True)
            board = CaptureBoard(config, outbox, encode_preview=lambda _: b"preview",
                                 encode_photo=lambda _: b"jpeg", model_loader=lambda _: StubModel())
            try:
                fix = {"timestamp_ms": now_ms(), "latitude": 37.5, "longitude": 127.0, "accuracy_m": 2}
                with patch.object(board.capture_archive, "record", side_effect=OSError("no space")), self.assertLogs():
                    board._process_frame("0" * 32, now_ms(), fix, b"frame", False)
                self.assertTrue(board.status()["capture_archive_error"])
                self.assertEqual(outbox.status()["pending"], 1)
                self.assertFalse(board.capture_archive.sessions()["sessions"])
            finally:
                board.close()
                outbox.close()

    def test_test_mode_stores_original_photo_location_and_verdict_without_upload(self):
        with TemporaryDirectory() as temp:
            outbox = Outbox(Path(temp) / "outbox.sqlite3", None, None)
            config = argparse.Namespace(board_id="test-board", device="fake", interval=0.05,
                                        model=Path("unused.json"), phone_timeout=10, max_accuracy=25,
                                        max_fix_age_ms=3000, camera_yaw_deg=90)
            jpeg = b"\xff\xd8camera-photo\xff\xd9"
            board = CaptureBoard(config, outbox, capture=capture, encode_preview=lambda _: b"preview",
                                 model_loader=lambda _: StubModel(), encode_photo=lambda _: jpeg)
            fix = {"timestamp_ms": now_ms(), "latitude": 37.5, "longitude": 127.0, "accuracy_m": 5}
            try:
                with serve(make_handler(board, CONTROL_TOKEN)) as base:
                    started = call(base, "session/start", {"test_mode": True, "initial_location": fix})[1]
                    self.assertTrue(started["test_mode"])
                    self.assertTrue(call(base, "status")[1]["test_mode"])
                    self.assertEqual(call(base, "session/start", {"test_mode": True})[1], started)
                    with self.assertRaises(HTTPError) as conflict:
                        call(base, "session/start", {})
                    self.assertEqual(conflict.exception.code, 409)
                    self.wait_until(lambda: board.status()["frames"])
                    call(base, "session/stop", {"session_id": started["session_id"]})
                    self.wait_until(lambda: board.status()["state"] == "idle")
                    record = call(base, "test-records")[1]["records"][-1]
                    self.assertNotIn("jpeg_base64", record)
                    self.assertEqual(record["location"]["timestamp_ms"], fix["timestamp_ms"])
                    self.assertGreaterEqual(record["captured_at_ms"], fix["timestamp_ms"])
                    self.assertEqual(record["decision"]["verdict"], "blocked")
                    self.assertEqual(record["session_id"], started["session_id"])
                    self.assertGreaterEqual(record["processing_ms"], 0)
                    self.assertTrue(call(base, "status")[1]["test_sessions_supported"])
                    with self.assertRaises(HTTPError) as denied:
                        call(base, "test-sessions", token="wrong")
                    self.assertEqual(denied.exception.code, 401)
                    summary, = call(base, "test-sessions")[1]["sessions"]
                    self.assertEqual(summary["session_id"], started["session_id"])
                    self.assertEqual(summary["photo_count"], summary["located_count"])
                    session_path = f'test-sessions/{started["session_id"]}/records'
                    with self.assertRaises(HTTPError) as invalid:
                        call(base, f"{session_path}?through=bad")
                    self.assertEqual(invalid.exception.code, 400)
                    page = call(base, f'{session_path}?through={summary["last_sequence"]}')[1]
                    self.assertEqual(page["records"][0], record)
                    reopened = TestArchive(board.archive.path)
                    detail = call(base, f'test-records/{record["id"]}')[1]
                    self.assertEqual(detail, reopened.get(record["id"]))
                    self.assertEqual(b64decode(detail["jpeg_base64"]), jpeg)
                    self.assertEqual(outbox.status()["pending"], 0)
                    with self.assertRaises(HTTPError) as denied:
                        call(base, f'test-records/{record["id"]}', token="wrong")
                    self.assertEqual(denied.exception.code, 401)
            finally:
                board.close()
                outbox.close()

    def test_archive_pages_return_each_record_once_and_keep_unavailable_decision(self):
        with TemporaryDirectory() as temp:
            archive = TestArchive(Path(temp) / "archive.sqlite3")
            for tick in range(archive.PAGE_SIZE + 2):
                archive.record({"captured_at_ms": tick, "location": None, "decision_status": "model_unconfigured",
                                "decision": None}, b"sample")
            first = archive.page()
            rest = archive.page(first["next_before"])
            self.assertIsNone(rest["next_before"])
            self.assertEqual([row["captured_at_ms"] for row in first["records"] + rest["records"]],
                             list(reversed(range(archive.PAGE_SIZE + 2))))
            self.assertIsNone(rest["records"][0]["location"])
            self.assertEqual(rest["records"][0]["decision_status"], "model_unconfigured")

    def test_sessions_index_legacy_records_and_page_a_stable_snapshot(self):
        with TemporaryDirectory() as temp:
            path = Path(temp) / "archive.sqlite3"
            first_id, second_id = "1" * 32, "2" * 32
            legacy = {
                "board_id": "board", "session_id": first_id, "captured_at_ms": 1,
                "location": None, "decision_status": "model_unconfigured", "decision": None,
            }
            with closing(sqlite3.connect(path)) as db, db:
                db.execute("""CREATE TABLE test_records (
                    sequence INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, metadata TEXT NOT NULL, jpeg BLOB NOT NULL
                )""")
                db.execute("INSERT INTO test_records (id, metadata, jpeg) VALUES (?, ?, ?)",
                           ("a" * 32, json.dumps(legacy), b"legacy"))
            archive = TestArchive(path)
            archive.PAGE_SIZE = archive.SESSION_RECORD_PAGE_SIZE = 1
            archive.record({**legacy, "session_id": second_id, "captured_at_ms": 2}, b"other")
            archive.record({**legacy, "captured_at_ms": 3, "location": {"latitude": 37.5},
                            "processing_ms": 5.4}, b"latest")
            first_page = archive.sessions()
            summary, = first_page["sessions"]
            self.assertEqual((summary["session_id"], summary["photo_count"], summary["located_count"]), (first_id, 2, 1))
            other, = archive.sessions(first_page["next_before"])["sessions"]
            self.assertEqual(other["session_id"], second_id)
            archive.record({**legacy, "captured_at_ms": 4}, b"after snapshot")
            first = archive.session_records(first_id, through=summary["last_sequence"])
            rest = archive.session_records(first_id, first["next_after"], summary["last_sequence"])
            self.assertIsNone(rest["next_after"])
            self.assertEqual(first["records"], [{**legacy, "id": "a" * 32}])
            self.assertEqual(rest["records"][0]["captured_at_ms"], 3)
            self.assertEqual(rest["records"][0]["processing_ms"], 5.4)
            self.assertEqual(archive.get("a" * 32)["jpeg_base64"], "bGVnYWN5")

    def test_next_capture_waits_for_decision_and_current_location_stays_fixed(self):
        with TemporaryDirectory() as temp:
            outbox = Outbox(Path(temp) / "queue.sqlite3", None, None)
            config = argparse.Namespace(board_id="test-board", device="fake", interval=0,
                                        model=Path("unused.json"), phone_timeout=10, max_accuracy=25,
                                        max_fix_age_ms=3000, camera_yaw_deg=90)
            steps = []
            context = []
            start_capture = Event()
            second_stage_started = Event()
            finish_second_stage = Event()
            next_capture = Event()
            finish_next_capture = Event()

            def capture_in_order(_device, snapshot):
                if not context:
                    self.assertTrue(start_capture.wait(3))
                    context.append(snapshot())
                    steps.append("capture 1")
                    return b"first frame", context[0]
                steps.append("capture 2")
                next_capture.set()
                self.assertTrue(finish_next_capture.wait(3))
                return b"second frame", snapshot()

            def gate(frame):
                self.assertEqual(frame, b"first frame")
                steps.append("stage 1")
                return "assessable", 0.9

            def passage(frame):
                self.assertEqual(frame, b"first frame")
                steps.append("stage 2")
                second_stage_started.set()
                self.assertTrue(finish_second_stage.wait(3))
                steps.append("decision")
                return "blocked", 0.9

            model = WalkwayModel.__new__(WalkwayModel)
            model.version = "test"
            model.gate = argparse.Namespace(predict=gate, minimum_confidence=0.6)
            model.passage = argparse.Namespace(predict=passage, minimum_confidence=0.6)
            board = CaptureBoard(config, outbox, capture=capture_in_order, encode_preview=lambda data: data,
                                 model_loader=lambda _: model)
            session = board.start()
            fix = {"session_id": session, "timestamp_ms": now_ms() - 100,
                   "latitude": 37.5, "longitude": 127.0, "accuracy_m": 5}
            try:
                board.add_fix(fix)
                start_capture.set()
                self.assertTrue(second_stage_started.wait(3))
                captured_at, _ = context[0]
                board.add_fix({**fix, "latitude": 37.6, "timestamp_ms": captured_at})
                self.assertFalse(next_capture.wait(0.05))
                self.assertEqual(board.status()["frames"], 0)
                finish_second_stage.set()
                self.assertTrue(next_capture.wait(3))
                board.stop(session)
                finish_next_capture.set()
                self.wait_until(lambda: board.status()["state"] == "idle")
                self.assertEqual(steps, ["capture 1", "stage 1", "stage 2", "decision", "capture 2"])
                with closing(sqlite3.connect(outbox.path)) as db:
                    saved = [json.loads(payload) for payload, in db.execute("SELECT payload FROM outbox")]
                self.assertEqual(len(saved), 1)
                self.assertEqual(saved[0]["captured_at_ms"], captured_at)
                self.assertEqual(saved[0]["location"]["timestamp_ms"], fix["timestamp_ms"])
                self.assertEqual(saved[0]["location"]["latitude"], fix["latitude"])
            finally:
                board.stop(session)
                start_capture.set()
                finish_second_stage.set()
                finish_next_capture.set()
                board.close()
                outbox.close()

    def test_pending_diagnostic_survives_restart(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            outbox = Outbox(root / "outbox.sqlite3", None, None)
            timestamp = now_ms()
            event = {"version": 1, "kind": "capture_test", "id": "1" * 32, "session_id": "2" * 32,
                     "board_id": "test-board", "captured_at_ms": timestamp, "camera_yaw_deg": 90,
                     "location": {"timestamp_ms": timestamp, "latitude": 37.5, "longitude": 127.0, "accuracy_m": 5}}
            outbox.enqueue(event)
            self.assertEqual(outbox.status()["pending"], 1)
            outbox.close()
            sink = Observations(root / "receiver.sqlite3")
            with serve(make_receiver(sink, UPLOAD_TOKEN)) as receiver:
                resumed = Outbox(outbox.path, f"{receiver}/v1/observations", UPLOAD_TOKEN)
                try:
                    self.wait_until(lambda: resumed.status()["pending"] == 0)
                    with closing(sqlite3.connect(sink.path)) as db:
                        saved = json.loads(db.execute("SELECT payload FROM observations").fetchone()[0])
                    self.assertEqual(saved["kind"], "capture_test")
                    self.assertNotIn("verdict", saved)
                finally:
                    resumed.close()


def archive_session(archive, session_id, times, verdict="blocked", jpeg=b"\xff\xd8photo\xff\xd9"):
    for index, stamp in enumerate(times):
        decision = None if verdict is None else {"model_version": "test", "verdict": verdict, "stage1": "assessable",
                                                 "stage2": verdict, "stage1_score": 0.9, "stage2_score": 0.81}
        archive.record({"board_id": "test-board", "session_id": session_id, "capture_kind": "normal",
                        "captured_at_ms": stamp, "location": None, "decision_status": "available" if decision else
                        "model_unconfigured", "decision": decision}, jpeg if not callable(jpeg) else jpeg(index))


def fake_builder(frames, total, outputs, progress, release=None):
    frames = list(frames)
    if release is not None:
        release.wait(3)
    for variant, path in outputs.items():
        Path(path).write_bytes(f"{variant}:{len(frames)}:{total}".encode())
    progress(len(frames))
    return len(frames) * 5


class SessionVideoTest(unittest.TestCase):
    def wait_for(self, videos, kind, session_id, state="ready"):
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            status = videos.status(kind, session_id)
            if status["state"] == state:
                return status
            time.sleep(0.01)
        self.fail(f"video did not become {state}: {videos.status(kind, session_id)}")

    def test_schedule_keeps_real_time_without_rounding_drift(self):
        times = [index * 470 for index in range(300)]
        counts = frame_schedule(times)
        self.assertEqual(len(counts), 300)
        self.assertEqual(sum(counts), round(300 * 470 * session_video.FPS / 1000))
        start = 0
        for index, count in enumerate(counts):
            self.assertLessEqual(abs(start - index * 470 * session_video.FPS / 1000), 1)
            start += count
        # Fast photos still appear once, a long pause is shortened and the last photo keeps a short hold.
        self.assertEqual(frame_schedule([0, 50, 60_050, 60_100]), [1, 299, 1, 3])
        self.assertEqual(frame_schedule([]), [])
        self.assertEqual(frame_schedule([5]), [20])

    def test_overlay_text_describes_each_decision(self):
        def record(decision, status="available"):
            return {"decision": decision, "decision_status": status}
        self.assertEqual(verdict_text(record({"verdict": "blocked", "stage2_score": 0.934}))[:2], ("불가", "점수 0.93"))
        self.assertEqual(verdict_text(record({"verdict": "passable", "stage2_score": 0.7}))[0], "원활")
        self.assertEqual(verdict_text(record({"verdict": "hold", "reason": "unassessable"}))[:2],
                         ("보류", "판정할 수 없는 장면"))
        self.assertEqual(verdict_text(record(None, "model_unconfigured"))[:2], ("판정 없음", "모델 미설정"))

    def test_build_once_report_progress_busy_and_prune_old_sessions(self):
        with TemporaryDirectory() as temp:
            archive = TestArchive(Path(temp) / "archive.sqlite3")
            first, second = "a" * 32, "b" * 32
            archive_session(archive, first, [1_000, 1_500, 2_000])
            archive_session(archive, second, [5_000])
            release = Event()
            built = []

            def builder(frames, total, outputs, progress):
                built.append(total)
                return fake_builder(frames, total, outputs, progress, release)

            videos = SessionVideos(Path(temp) / "videos", {"capture": archive, "test": archive}, builder=builder)
            self.assertEqual(videos.status("capture", first), {"state": "none"})
            self.assertEqual(videos.request("capture", first)["photo_count"], 3)
            self.assertEqual(videos.status("capture", first)["state"], "building")
            self.assertEqual(videos.request("capture", first)["state"], "building")
            with self.assertRaises(session_video_api_error()) as busy:
                videos.request("capture", second)
            self.assertEqual(busy.exception.code, "video_busy")
            release.set()
            ready = self.wait_for(videos, "capture", first)
            self.assertEqual((ready["photo_count"], ready["started_at_ms"], ready["ended_at_ms"], ready["frames"]),
                             (3, 1_000, 2_000, 15))
            self.assertEqual(videos.file("capture", first, "overlay").read_bytes(), b"overlay:3:3")
            self.assertEqual(videos.request("capture", first)["state"], "ready")
            self.assertEqual(built, [3])
            with self.assertRaises(session_video_api_error()) as missing:
                videos.request("capture", "c" * 32)
            self.assertEqual(missing.exception.status, 404)
            with self.assertRaises(session_video_api_error()):
                videos.file("capture", second, "clean")
            with patch.object(session_video, "KEEP_SESSIONS", 1):
                videos.request("capture", second)
                self.wait_for(videos, "capture", second)
            self.assertEqual(videos.status("capture", first), {"state": "none"})
            self.assertEqual(sorted(path.name for path in (Path(temp) / "videos").iterdir()),
                             sorted([f"capture-{second}.json", f"capture-{second}-clean.mp4", f"capture-{second}-overlay.mp4"]))

    def test_encoder_failure_is_reported_and_can_be_retried(self):
        with TemporaryDirectory() as temp:
            archive = TestArchive(Path(temp) / "archive.sqlite3")
            session_id = "d" * 32
            archive_session(archive, session_id, [1_000, 1_400])
            failures = [RuntimeError("no encoder")]

            def builder(frames, total, outputs, progress):
                if failures:
                    raise failures.pop()
                return fake_builder(frames, total, outputs, progress)

            videos = SessionVideos(Path(temp) / "videos", {"capture": archive, "test": archive}, builder=builder)
            videos.request("capture", session_id)
            failed = self.wait_for(videos, "capture", session_id, "error")
            self.assertEqual(failed["error"], "video_encoder_unavailable")
            self.assertEqual(list((Path(temp) / "videos").glob("*.mp4")), [])
            videos.request("capture", session_id)
            self.wait_for(videos, "capture", session_id)

    def test_board_api_builds_and_streams_session_videos(self):
        with TemporaryDirectory() as temp:
            outbox = Outbox(Path(temp) / "outbox.sqlite3", None, None)
            config = argparse.Namespace(board_id="test-board", device="fake", interval=0.05,
                                        model=Path("unused.json"), phone_timeout=10, max_accuracy=25,
                                        max_fix_age_ms=3000, camera_yaw_deg=90)
            board = CaptureBoard(config, outbox, capture=capture, encode_preview=lambda _: b"preview",
                                 model_loader=lambda _: StubModel(), encode_photo=lambda _: b"photo")
            board.videos.builder = fake_builder
            session_id = "e" * 32
            archive_session(board.capture_archive, session_id, [10_000, 10_500])
            try:
                with serve(make_handler(board, CONTROL_TOKEN)) as base:
                    path = f"capture-sessions/{session_id}/video"
                    self.assertTrue(call(base, "status")[1]["session_videos_supported"])
                    self.assertEqual(call(base, path)[1], {"state": "none"})
                    with self.assertRaises(HTTPError) as early:
                        call(base, f"{path}/clean.mp4")
                    self.assertEqual(early.exception.code, 404)
                    with self.assertRaises(HTTPError) as denied:
                        call(base, path, {}, token="wrong")
                    self.assertEqual(denied.exception.code, 401)
                    code, accepted = call(base, path, {})
                    self.assertEqual((code, accepted["photo_count"]), (202, 2))
                    self.wait_for(board.videos, "capture", session_id)
                    ready = call(base, path)[1]
                    self.assertEqual((ready["state"], ready["started_at_ms"], ready["files"]["clean"]["bytes"]),
                                     ("ready", 10_000, len(b"clean:2:2")))
                    self.assertEqual(call(base, f"{path}/clean.mp4"), (200, b"clean:2:2"))
                    self.assertEqual(call(base, f"{path}/overlay.mp4"), (200, b"overlay:2:2"))
                    for bad in (f"{path}/raw.mp4", f"test-sessions/{session_id}/video/clean.mp4"):
                        with self.assertRaises(HTTPError) as missing:
                            call(base, bad)
                        self.assertEqual(missing.exception.code, 404)
                    started = call(base, "session/start", {})[1]["session_id"]
                    with self.assertRaises(HTTPError) as running:
                        call(base, f"test-sessions/{session_id}/video", {})
                    self.assertEqual(running.exception.code, 409)
                    board.stop(started)
                    self.wait_until_idle(board)
            finally:
                board.close()
                outbox.close()

    def wait_until_idle(self, board):
        deadline = time.monotonic() + 3
        while board.status()["state"] != "idle":
            if time.monotonic() > deadline:
                self.fail("capture did not stop")
            time.sleep(0.01)

    def test_real_encoder_writes_both_videos_in_real_time(self):
        try:
            import cv2
            import numpy as np
            import PIL  # noqa: F401
        except ImportError:
            self.skipTest("OpenCV and Pillow are installed on the board")
        with TemporaryDirectory() as temp:
            archive = TestArchive(Path(temp) / "archive.sqlite3")
            session_id = "f" * 32

            def photo(index):
                image = np.full((1080, 1920, 3), (40 + index * 60, 90, 160), np.uint8)
                return cv2.imencode(".jpg", image)[1].tobytes()

            archive_session(archive, session_id, [0, 500, 1_000], jpeg=photo)
            videos = SessionVideos(Path(temp) / "videos", {"capture": archive, "test": archive})
            try:
                session_video.open_writer(Path(temp) / "probe.mp4").release()
            except RuntimeError:
                self.skipTest("this OpenCV build has no H.264 writer")
            videos.request("capture", session_id)
            ready = self.wait_for(videos, "capture", session_id)
            self.assertEqual(ready["frames"], 15)
            frames = {}
            for variant in session_video.VARIANTS:
                reader = cv2.VideoCapture(str(videos.file("capture", session_id, variant)))
                self.assertEqual(reader.get(cv2.CAP_PROP_FRAME_COUNT), 15)
                self.assertEqual((reader.get(cv2.CAP_PROP_FRAME_WIDTH), reader.get(cv2.CAP_PROP_FRAME_HEIGHT)),
                                 (1280, 720))
                frames[variant] = reader.read()[1]
                reader.release()
            # The verdict box changes the top-left corner of the overlay video only.
            corner = (slice(40, 90), slice(50, 120))
            self.assertGreater(abs(frames["overlay"][corner].astype(int) - frames["clean"][corner].astype(int)).mean(), 20)


def session_video_api_error():
    from src.field_capture.http_api import ApiError
    return ApiError

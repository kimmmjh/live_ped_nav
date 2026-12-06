"""Turn the archived photos of one capture session into MP4 videos for demos.

Each photo stays on screen from its capture time until the next photo, so the video runs in real
time and lines up with a phone video recorded during the same session. Two files are written:
"clean" (photos only) and "overlay" (each photo with the board's verdict drawn on it).
"""

from datetime import datetime, timedelta, timezone
import json
import logging
import os
from pathlib import Path
import statistics
from threading import Lock, Thread
import time

FPS = 10
KST = timezone(timedelta(hours=9))  # the board clock runs in UTC; Korea has no daylight saving
SIZE = (1280, 720)
MAX_HOLD_MS = 30_000  # a long pause in the photo stream is shortened to this
LAST_HOLD_MS = (300, 2_000)  # the last photo stays for the usual interval, within these bounds
KEEP_SESSIONS = 10
VARIANTS = ("clean", "overlay")
FONT_PATHS = (
    "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
    "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
)
VERDICTS = {  # label, RGB colour
    "passable": ("원활", (24, 128, 72)),
    "blocked": ("불가", (201, 48, 58)),
    "hold": ("보류", (96, 96, 96)),
}
HOLD_REASONS = {
    "unassessable": "판정할 수 없는 장면",
    "stage1_low_confidence": "판정 확신 낮음",
    "stage2_low_confidence": "판정 확신 낮음",
}


class Timeline:
    """Convert photo display times to whole video frames without accumulating rounding drift."""

    def __init__(self, fps=FPS):
        self.fps = fps
        self.elapsed_ms = 0
        self.written = 0

    def add(self, hold_ms):
        self.elapsed_ms += hold_ms
        count = max(1, round(self.elapsed_ms * self.fps / 1000) - self.written)  # every photo appears
        self.written += count
        return count


def last_hold(gaps):
    usual = statistics.median(gaps) if gaps else LAST_HOLD_MS[1]
    return min(max(usual, LAST_HOLD_MS[0]), LAST_HOLD_MS[1])


def frame_schedule(times_ms, fps=FPS):
    """Return how many video frames each photo is shown for, keeping the total in real time."""
    if not times_ms:
        return []
    gaps = [max(0, b - a) for a, b in zip(times_ms, times_ms[1:])]
    timeline = Timeline(fps)
    return [timeline.add(min(gap, MAX_HOLD_MS)) for gap in gaps] + [timeline.add(last_hold(gaps))]


def verdict_text(record):
    """Return (label, detail, RGB colour) for the overlay of one archived record."""
    decision = record.get("decision")
    if not decision:
        status = record.get("decision_status")
        return "판정 없음", "모델 미설정" if status == "model_unconfigured" else "처리 오류", (96, 96, 96)
    verdict = decision.get("verdict")
    label, tint = VERDICTS.get(verdict, (str(verdict), (96, 96, 96)))
    if verdict == "hold":
        return label, HOLD_REASONS.get(decision.get("reason"), "판정 보류"), tint
    score = decision.get("stage2_score")
    return label, f"점수 {score:.2f}" if isinstance(score, (int, float)) else "", tint


class Overlay:
    def __init__(self):
        from PIL import ImageFont

        self.font = self.small = None
        for path in FONT_PATHS:
            if os.path.exists(path):
                try:
                    self.font = ImageFont.truetype(path, 46, index=1)  # index 1: Korean face of the collection
                    self.small = ImageFont.truetype(path, 26, index=1)
                    break
                except OSError:
                    continue
        if self.font is None:
            logging.warning("Korean font not found; the overlay uses the default font")
            self.font = self.small = ImageFont.load_default()

    def draw(self, bgr, record, index, total):
        import numpy as np
        from PIL import Image, ImageDraw

        label, detail, tint = verdict_text(record)
        image = Image.fromarray(bgr[:, :, ::-1])
        draw = ImageDraw.Draw(image)
        clock = datetime.fromtimestamp(record["captured_at_ms"] / 1000, KST).strftime("%H:%M:%S")
        located = "위치 연결" if record.get("location") else "위치 없음"
        lines = [(label, self.font, (255, 255, 255)), (detail, self.small, (255, 255, 255)),
                 (f"{clock} · {index}/{total} · {located}", self.small, (230, 230, 230))]
        x, y, pad = 28, 24, 18
        widths = [draw.textbbox((0, 0), text, font=font)[2] for text, font, _ in lines if text]
        heights = [draw.textbbox((0, 0), text, font=font)[3] for text, font, _ in lines if text]
        box = (x, y, x + max(widths) + pad * 2, y + sum(heights) + pad * 2 + 8 * (len(heights) - 1))
        draw.rounded_rectangle(box, radius=18, fill=tint)
        cursor = y + pad
        for text, font, fill in lines:
            if not text:
                continue
            draw.text((x + pad, cursor), text, font=font, fill=fill)
            cursor += draw.textbbox((0, 0), text, font=font)[3] + 8
        return np.asarray(image)[:, :, ::-1].copy()


def fit(frame, size=SIZE):
    """Scale a BGR frame into size, padding with black when the aspect ratio differs."""
    import cv2
    import numpy as np

    width, height = size
    scale = min(width / frame.shape[1], height / frame.shape[0])
    resized = cv2.resize(frame, (max(1, round(frame.shape[1] * scale)), max(1, round(frame.shape[0] * scale))),
                         interpolation=cv2.INTER_AREA)
    if resized.shape[1] == width and resized.shape[0] == height:
        return resized
    canvas = np.zeros((height, width, 3), np.uint8)
    top, left = (height - resized.shape[0]) // 2, (width - resized.shape[1]) // 2
    canvas[top:top + resized.shape[0], left:left + resized.shape[1]] = resized
    return canvas


def open_writer(path, fps=FPS, size=SIZE):
    import cv2

    writer = cv2.VideoWriter(str(path), cv2.CAP_FFMPEG, cv2.VideoWriter_fourcc(*"avc1"), float(fps), size)
    if not writer.isOpened():
        raise RuntimeError("H.264 video writer unavailable")
    return writer


def build_videos(frames, total, outputs, progress=lambda done: None, writer_factory=open_writer):
    """Write the clean and overlay videos from (metadata, jpeg) pairs in capture order.

    frames is read once; total is its length. Returns the number of video frames in each file.
    """
    import cv2
    import numpy as np

    writers = {}
    try:
        for variant in VARIANTS:
            writers[variant] = writer_factory(outputs[variant])
        overlay = Overlay()
        timeline = Timeline()
        gaps = []
        done = 0

        def emit(record, jpeg, count):
            nonlocal done
            image = cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR)
            if image is None:
                raise ValueError("archived photo cannot be decoded")
            clean = fit(image)
            labelled = overlay.draw(clean, record, done + 1, total)
            for _ in range(count):
                writers["clean"].write(clean)
                writers["overlay"].write(labelled)
            done += 1
            progress(done)

        # A photo stays until the next one, so each photo is written once the next time is known.
        pending = None
        for record, jpeg in frames:
            if pending is not None:
                gap = max(0, record["captured_at_ms"] - pending[0]["captured_at_ms"])
                gaps.append(gap)
                emit(*pending, timeline.add(min(gap, MAX_HOLD_MS)))
            pending = (record, jpeg)
        if pending is not None:
            emit(*pending, timeline.add(last_hold(gaps)))
        return timeline.written
    finally:
        for writer in writers.values():
            writer.release()


class SessionVideos:
    """Build videos in the background, one session at a time, and keep the most recent ones."""

    def __init__(self, folder, archives, builder=build_videos, clock=time.time):
        self.folder = Path(folder)
        self.archives = archives  # {"capture": TestArchive, "test": TestArchive}
        self.builder = builder
        self.clock = clock
        self.lock = Lock()
        self.active = None  # (kind, session_id) being built
        self.progress = {}

    def _paths(self, kind, session_id):
        stem = f"{kind}-{session_id}"
        return (self.folder / f"{stem}.json",
                {variant: self.folder / f"{stem}-{variant}.mp4" for variant in VARIANTS})

    def _read(self, kind, session_id):
        meta_path, _ = self._paths(kind, session_id)
        try:
            return json.loads(meta_path.read_text())
        except (OSError, ValueError):
            return None

    def status(self, kind, session_id):
        with self.lock:
            if self.active == (kind, session_id):
                done, total = self.progress.get((kind, session_id), (0, 0))
                return {"state": "building", "photos_done": done, "photo_count": total}
        meta = self._read(kind, session_id)
        if meta is None:
            return {"state": "none"}
        _, outputs = self._paths(kind, session_id)
        if meta.get("state") == "ready" and not all(path.exists() for path in outputs.values()):
            return {"state": "none"}
        return meta

    def request(self, kind, session_id):
        from .http_api import ApiError

        archive = self.archives[kind]
        with self.lock:
            if self.active == (kind, session_id):
                return {"state": "building"}
            if self.active is not None:
                raise ApiError(409, "video_busy")
            current = self.status_unlocked(kind, session_id)
            if current.get("state") == "ready":
                return current
            total = archive.session_photo_count(session_id)
            if total == 0:
                raise ApiError(404, "session_not_found")
            self.active = (kind, session_id)
            self.progress[(kind, session_id)] = (0, total)
        Thread(target=self._build, args=(kind, session_id, total), daemon=True, name="session-video").start()
        return {"state": "building", "photos_done": 0, "photo_count": total}

    def status_unlocked(self, kind, session_id):
        meta = self._read(kind, session_id)
        _, outputs = self._paths(kind, session_id)
        if meta and meta.get("state") == "ready" and all(path.exists() for path in outputs.values()):
            return meta
        return {"state": "none"}

    def file(self, kind, session_id, variant):
        from .http_api import ApiError

        if variant not in VARIANTS:
            raise ApiError(404, "not_found")
        if self.status(kind, session_id).get("state") != "ready":
            raise ApiError(404, "video_not_ready")
        return self._paths(kind, session_id)[1][variant]

    def _build(self, kind, session_id, total):
        meta_path, outputs = self._paths(kind, session_id)
        partial = {variant: path.with_name(path.stem + ".partial.mp4") for variant, path in outputs.items()}
        started = time.monotonic()
        try:
            self.folder.mkdir(parents=True, exist_ok=True)
            self._prune(keep=KEEP_SESSIONS - 1)
            archive = self.archives[kind]
            first = last = None

            def frames():
                nonlocal first, last
                for record, jpeg in archive.session_photos(session_id):
                    first = record["captured_at_ms"] if first is None else first
                    last = record["captured_at_ms"]
                    yield record, jpeg

            def progress(done):
                with self.lock:
                    self.progress[(kind, session_id)] = (done, total)

            video_frames = self.builder(frames(), total, partial, progress)
            for variant, path in partial.items():
                os.replace(path, outputs[variant])
            meta = {"state": "ready", "session_id": session_id, "capture_kind": kind,
                    "photo_count": total, "started_at_ms": first, "ended_at_ms": last,
                    "fps": FPS, "width": SIZE[0], "height": SIZE[1], "frames": video_frames,
                    "duration_ms": round(video_frames * 1000 / FPS),
                    "files": {variant: {"bytes": path.stat().st_size} for variant, path in outputs.items()},
                    "built_at_ms": round(self.clock() * 1000),
                    "build_ms": round((time.monotonic() - started) * 1000)}
        except Exception as error:
            logging.exception("Could not build the session video")
            meta = {"state": "error", "session_id": session_id, "capture_kind": kind,
                    "error": "video_encoder_unavailable" if isinstance(error, RuntimeError) else "video_build_failed"}
            for path in partial.values():
                path.unlink(missing_ok=True)
        try:
            tmp = meta_path.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(meta, separators=(",", ":")))
            os.replace(tmp, meta_path)
        except OSError:
            logging.exception("Could not record the session video state")
        with self.lock:
            self.active = None
            self.progress.pop((kind, session_id), None)

    def _prune(self, keep):
        groups = sorted(self.folder.glob("*.json"), key=lambda path: path.stat().st_mtime, reverse=True)
        for meta_path in groups[keep:]:
            for path in self.folder.glob(meta_path.stem + "*"):
                path.unlink(missing_ok=True)

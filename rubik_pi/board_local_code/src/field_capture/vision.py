"""V4L2 capture and the ONNX walkway models (two-stage QNN or score-blending CPU cascade) used by the field service."""

import json
import math
from pathlib import Path


def capture_frame(device, snapshot):
    import cv2

    # Start a new stream for each read so a frame buffered during inference cannot be reused.
    camera = cv2.VideoCapture(device, cv2.CAP_V4L2)
    try:
        if not camera.isOpened():
            raise RuntimeError(f"Cannot open camera {device}")
        camera.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
        camera.set(cv2.CAP_PROP_FRAME_WIDTH, 1920)
        camera.set(cv2.CAP_PROP_FRAME_HEIGHT, 1080)
        camera.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        if not camera.grab():
            raise RuntimeError("Camera stopped returning frames")
        context = snapshot()
        ok, frame = camera.retrieve()
        if not ok:
            raise RuntimeError("Cannot decode camera frame")
        return frame, context
    finally:
        camera.release()


def open_preview_camera(device):
    """Open a continuous 720p stream for the idle live preview; the caller releases it."""
    import cv2

    camera = cv2.VideoCapture(device, cv2.CAP_V4L2)
    if not camera.isOpened():
        camera.release()
        raise RuntimeError(f"Cannot open camera {device}")
    camera.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
    camera.set(cv2.CAP_PROP_FRAME_WIDTH, 1280)
    camera.set(cv2.CAP_PROP_FRAME_HEIGHT, 720)
    camera.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    return camera


class V4l2Controls:
    """Set UVC controls through VIDIOC_S_CTRL (no v4l2-ctl needed)."""

    BRIGHTNESS = 0x00980900
    GAIN = 0x00980913
    BACKLIGHT_COMPENSATION = 0x0098091C
    AUTO_EXPOSURE = 0x009A0901  # 1 manual, 3 aperture priority (auto)
    EXPOSURE_ABSOLUTE = 0x009A0902  # units of 100 µs
    DYNAMIC_FRAMERATE = 0x009A0903
    FOCUS_ABSOLUTE = 0x009A090A  # 0 is the far end on the C922
    FOCUS_AUTO = 0x009A090C

    def __init__(self, device):
        import os

        self.fd = os.open(device, os.O_RDWR)

    def set(self, control, value):
        import ctypes
        import fcntl

        class Control(ctypes.Structure):
            _fields_ = [("id", ctypes.c_uint32), ("value", ctypes.c_int32)]

        request = (3 << 30) | (ctypes.sizeof(Control) << 16) | (ord("V") << 8) | 28  # VIDIOC_S_CTRL
        fcntl.ioctl(self.fd, request, Control(id=control, value=value))

    def close(self):
        import os

        os.close(self.fd)


class ExposureTuner:
    """Brighten dark scenes by raising the camera's auto-exposure target and backlight compensation.

    The C922 keeps auto exposure on; its brightness control acts as the exposure target, and backlight
    compensation weights exposure toward the darker lower frame (the sidewalk) when the sky is bright.
    """

    LEVELS = ((128, 0), (144, 0), (160, 1), (176, 1), (192, 1))  # (brightness, backlight compensation)
    DARK = 90  # mean luma of the lower two thirds below this raises one level
    BRIGHT = 135  # above this lowers one level

    def __init__(self, controls):
        self.controls = controls
        self.level = 0
        self.luma = None
        self._apply()

    def _apply(self):
        brightness, backlight = self.LEVELS[self.level]
        self.controls.set(V4l2Controls.BRIGHTNESS, brightness)
        self.controls.set(V4l2Controls.BACKLIGHT_COMPENSATION, backlight)

    def update(self, frame):
        self.luma = lower_luma(frame)
        level = self.level
        if self.luma < self.DARK and level < len(self.LEVELS) - 1:
            level += 1
        elif self.luma > self.BRIGHT and level > 0:
            level -= 1
        if level != self.level:
            self.level = level
            self._apply()

    def settings(self):
        brightness, backlight = self.LEVELS[self.level]
        return {"mode": "auto", "brightness": brightness, "backlight_compensation": backlight,
                "lower_luma": None if self.luma is None else round(self.luma, 1)}

    def reset(self):
        self.level = 0
        self._apply()


def lower_luma(frame):
    """Mean BT.601 luma of a subsampled view of the lower two thirds (the sidewalk side) of a BGR frame."""
    import numpy as np

    lower = frame[frame.shape[0] // 3::8, ::8]
    return float(np.dot(lower.reshape(-1, 3).mean(axis=0), (0.114, 0.587, 0.299)))


class ShutterTuner:
    """Vehicle mode: a short manual exposure against motion blur, brightened with gain first.

    At 30 km/h a sidewalk 5 m away moves about 2,300 px/s across the 1920 px C922 frame, so a 2 ms
    exposure blurs about 5 px instead of about 75 px at 33 ms. Gain rises before the exposure; in dark
    scenes the exposure grows to at most 10 ms, still well under the auto exposure.
    """

    # (exposure in 100 µs units, gain): shortest/cleanest first, brightest last.
    LADDER = ((3, 0), (5, 0), (8, 0), (12, 0), (16, 0), (20, 0),
              (20, 32), (20, 64), (20, 96), (20, 128), (20, 160), (20, 192), (20, 224), (20, 255),
              (30, 255), (45, 255), (70, 255), (100, 255))
    START = 9  # 2 ms, gain 128
    TARGET_LOW, TARGET_HIGH = 85, 140

    def __init__(self, controls):
        self.controls = controls
        self.index = self.START
        self.luma = None
        for control, value in ((V4l2Controls.AUTO_EXPOSURE, 1), (V4l2Controls.DYNAMIC_FRAMERATE, 0),
                               (V4l2Controls.BRIGHTNESS, 128), (V4l2Controls.BACKLIGHT_COMPENSATION, 0),
                               (V4l2Controls.FOCUS_AUTO, 0), (V4l2Controls.FOCUS_ABSOLUTE, 0)):
            controls.set(control, value)
        self._apply()

    def _apply(self):
        exposure, gain = self.LADDER[self.index]
        self.controls.set(V4l2Controls.EXPOSURE_ABSOLUTE, exposure)
        self.controls.set(V4l2Controls.GAIN, gain)

    def update(self, frame):
        self.luma = lower_luma(frame)
        step = 0
        if self.luma < self.TARGET_LOW:
            step = 3 if self.luma < 40 else 1
        elif self.luma > self.TARGET_HIGH:
            step = -3 if self.luma > 200 else -1
        index = min(max(self.index + step, 0), len(self.LADDER) - 1)
        if index != self.index:
            self.index = index
            self._apply()

    def settings(self):
        exposure, gain = self.LADDER[self.index]
        return {"mode": "vehicle", "exposure_ms": exposure / 10, "gain": gain,
                "lower_luma": None if self.luma is None else round(self.luma, 1)}

    def reset(self):
        # Exposure time cannot be written while auto exposure is on, so switch modes last.
        self.controls.set(V4l2Controls.GAIN, 0)
        self.controls.set(V4l2Controls.FOCUS_AUTO, 1)
        self.controls.set(V4l2Controls.DYNAMIC_FRAMERATE, 1)
        self.controls.set(V4l2Controls.AUTO_EXPOSURE, 3)


CAMERA_MODES = {"auto": ExposureTuner, "vehicle": ShutterTuner}


def open_capture_camera(device):
    import cv2

    camera = cv2.VideoCapture(device, cv2.CAP_V4L2)
    if not camera.isOpened():
        camera.release()
        raise RuntimeError(f"Cannot open camera {device}")
    camera.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))
    camera.set(cv2.CAP_PROP_FRAME_WIDTH, 1920)
    camera.set(cv2.CAP_PROP_FRAME_HEIGHT, 1080)
    camera.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    return camera


class CameraStream:
    """Keep the camera streaming for a whole capture session.

    Reopening the camera per frame cost about 0.4-0.5 s and returned the first frame before auto
    exposure settled (about 20 % darker indoors). Frames queued while the model runs are drained, and
    the frame returned is the first one that had to be waited for, so it was captured after the call.
    """

    WARM_UP_S = 0.6
    FRESH_GRAB_S = 0.012  # a grab that returns faster than this came from the driver's queue
    MAX_DRAIN = 12

    def __init__(self, open_camera=open_capture_camera, controls=V4l2Controls, clock=None):
        import time

        self.mode = "auto"  # set by the board before each session: auto or vehicle
        self.open_camera = open_camera
        self.controls_factory = controls
        self.clock = clock or time.perf_counter
        self.camera = None
        self.controls = None
        self.tuner = None
        self.settings = None

    def __call__(self, device, snapshot):
        if self.camera is None:
            self._open(device)
        for _ in range(self.MAX_DRAIN):
            started = self.clock()
            if not self.camera.grab():
                raise RuntimeError("Camera stopped returning frames")
            if self.clock() - started >= self.FRESH_GRAB_S:
                break
        context = snapshot()
        ok, frame = self.camera.retrieve()
        if not ok:
            raise RuntimeError("Cannot decode camera frame")
        if self.tuner:
            self.settings = self.tuner.settings()  # settings in effect for this frame
            self.tuner.update(frame)
        return frame, context

    def _open(self, device):
        import logging

        self.camera = self.open_camera(device)
        try:
            self.controls = self.controls_factory(device)
            self.tuner = CAMERA_MODES[self.mode](self.controls)
        except OSError:
            logging.warning("Camera controls unavailable; capturing without exposure tuning", exc_info=True)
            self.controls = self.tuner = None
        warm_until = self.clock() + self.WARM_UP_S
        while self.clock() < warm_until:  # let auto exposure settle before the first capture
            if not self.camera.grab():
                raise RuntimeError("Camera stopped returning frames")

    def close(self):
        import logging

        if self.tuner:
            try:
                self.tuner.reset()
            except OSError:
                logging.warning("Could not restore camera brightness", exc_info=True)
        if self.controls:
            self.controls.close()
        if self.camera is not None:
            self.camera.release()
        self.camera = self.controls = self.tuner = self.settings = None


def preview_jpeg(frame):
    import cv2

    height, width = frame.shape[:2]
    if width > 640:
        frame = cv2.resize(frame, (640, max(1, round(height * 640 / width))), interpolation=cv2.INTER_AREA)
    return encode_jpeg(frame, quality=78)


def encode_jpeg(frame, quality=88):
    import cv2

    ok, jpeg = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, quality])
    if not ok:
        raise RuntimeError("Cannot encode camera JPEG")
    return jpeg.tobytes()


class OnnxStage:
    def __init__(self, config, root, providers, use_qnn, labels):
        import numpy as np
        import onnxruntime as ort

        self.np = np
        self.labels = config["labels"]
        if sorted(self.labels) != sorted(labels):
            raise ValueError(f"Expected two labels from {labels}")
        self.mean = np.asarray(config["mean"], dtype=np.float32)
        self.std = np.asarray(config["std"], dtype=np.float32)
        if (self.mean.shape != (3,) or self.std.shape != (3,)
                or not np.isfinite(self.mean).all() or not np.isfinite(self.std).all()
                or np.any(self.std <= 0)):
            raise ValueError("mean and std must contain three finite RGB values and std must be positive")
        self.threshold = float(config["threshold"])
        rule = config.get("decision_rule", "minimum_confidence")
        if rule not in {"minimum_confidence", "class_1_threshold", "normalized_margin"}:
            raise ValueError("Unknown model decision rule")
        self.class_1_threshold = rule == "class_1_threshold"
        # normalized_margin: class 1 when weight * (logit_1 - logit_0 - center) / scale >= threshold.
        self.normalized_margin = rule == "normalized_margin"
        if self.normalized_margin:
            self.center = float(config["center"])
            self.scale = float(config["scale"])
            self.weight = float(config.get("weight", 1.0))
            if (not all(math.isfinite(n) for n in (self.center, self.scale, self.weight, self.threshold))
                    or self.scale <= 0 or self.weight <= 0):
                raise ValueError("normalized_margin needs finite center and threshold and positive scale and weight")
        else:
            minimum = 0 if self.class_1_threshold else 0.5
            if not minimum <= self.threshold <= 1:
                raise ValueError(f"Model threshold must be between {minimum} and 1")
        self.minimum_confidence = self.threshold if rule == "minimum_confidence" else 0
        # Five-way surface-evidence heads are summed into two classes: outputs 0-1 and 2-4.
        self.output_classes = config.get("output_classes", 2)
        if self.output_classes not in {2, 5}:
            raise ValueError("output_classes must be 2 or 5")
        # stage1_rgb: the second stage resizes the first stage's letterboxed RGB instead of the camera frame.
        self.source = config.get("input", "frame")
        if self.source not in {"frame", "stage1_rgb"}:
            raise ValueError("input must be frame or stage1_rgb")
        self.resize = config["resize"]
        if self.resize not in {"letterbox", "letterbox_bilinear", "scale"}:
            raise ValueError("resize must be letterbox, letterbox_bilinear, or scale")
        self.pad = config.get("pad", 0)
        if type(self.pad) is not int or not 0 <= self.pad <= 255:
            raise ValueError("pad must be an RGB pixel value between 0 and 255")
        options = ort.SessionOptions()
        if use_qnn:
            options.add_session_config_entry("session.disable_cpu_ep_fallback", "1")
        model = Path(config["path"])
        self.session = ort.InferenceSession(str(root / model), sess_options=options, providers=providers)
        if use_qnn and self.session.get_providers()[0] != "QNNExecutionProvider":
            raise RuntimeError("ONNX Runtime did not initialize the QNN provider")
        self.session.disable_fallback()
        inputs, outputs = self.session.get_inputs(), self.session.get_outputs()
        if len(inputs) != 1 or len(outputs) != 1:
            raise ValueError("Each ONNX model must expose one input and one logits output")
        input_ = inputs[0]
        if (input_.type != "tensor(float)" or len(input_.shape) != 4 or input_.shape[:2] != [1, 3]
                or any(type(size) is not int or size <= 0 for size in input_.shape[2:])):
            raise ValueError("ONNX input must be a fixed float32 [1, 3, H, W] tensor")
        self.height, self.width = input_.shape[2:]
        self.input_name = input_.name
        self.output_name = outputs[0].name

    def predict(self, frame):
        return self.classify(self.prepare_frame(frame))

    def prepare_rgb(self, rgb):
        """Letterbox an RGB image (the first stage input) with PIL bilinear, allowing upscaling."""
        from PIL import Image

        np = self.np
        height, width = rgb.shape[:2]
        if (height, width) == (self.height, self.width):
            return rgb
        scale = min(self.width / width, self.height / height)
        scaled_w = max(1, round(width * scale))
        scaled_h = max(1, round(height * scale))
        resized = np.asarray(Image.fromarray(rgb).resize((scaled_w, scaled_h), Image.Resampling.BILINEAR))
        canvas = np.full((self.height, self.width, 3), self.pad, dtype=np.uint8)
        y, x = (self.height - scaled_h) // 2, (self.width - scaled_w) // 2
        canvas[y:y + scaled_h, x:x + scaled_w] = resized
        return canvas

    def prepare_frame(self, frame):
        import cv2

        np = self.np
        height, width = frame.shape[:2]
        if self.resize == "scale" and width * self.height != height * self.width:
            raise ValueError("Camera and model aspect ratios differ; configure letterbox or match the capture size")
        scale = min(self.width / width, self.height / height)
        if self.resize == "letterbox_bilinear":
            scale = min(scale, 1.0)
        scaled_w = max(1, round(width * scale))
        scaled_h = max(1, round(height * scale))
        if self.resize == "letterbox_bilinear":
            from PIL import Image

            image = Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
            rgb = np.asarray(image.resize((scaled_w, scaled_h), Image.Resampling.BILINEAR))
        else:
            interpolation = cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR
            rgb = cv2.cvtColor(cv2.resize(frame, (scaled_w, scaled_h), interpolation=interpolation), cv2.COLOR_BGR2RGB)
        if (scaled_h, scaled_w) != (self.height, self.width):
            canvas = np.full((self.height, self.width, 3), self.pad, dtype=np.uint8)
            y, x = (self.height - scaled_h) // 2, (self.width - scaled_w) // 2
            canvas[y:y + scaled_h, x:x + scaled_w] = rgb
            rgb = canvas
        return rgb

    def classify(self, rgb):
        """Return the label and that label's softmax probability over the two classes."""
        np = self.np
        normalized = (rgb.astype(np.float32) / 255 - self.mean) / self.std
        tensor = np.ascontiguousarray(normalized.transpose(2, 0, 1)[None])
        logits = self.session.run([self.output_name], {self.input_name: tensor})[0]
        count = self.output_classes
        if logits.shape not in {(1, count), (count,)} or any(not math.isfinite(float(n)) for n in logits.flat):
            raise ValueError(f"Expected {count} finite ONNX logits")
        logits = logits.flatten().astype(np.float32)
        if count == 5:
            logits = np.array([np.logaddexp.reduce(logits[:2]), np.logaddexp.reduce(logits[2:])], dtype=np.float32)
        index = None
        if self.normalized_margin:
            margin = np.float32(logits[1] - logits[0])
            score = np.float32(self.weight) * (margin - np.float32(self.center)) / np.float32(self.scale)
            index = int(score >= self.threshold)
        if not self.class_1_threshold:
            logits = logits.astype(np.float64)
        scores = np.exp(logits - logits.max())
        probabilities = scores / scores.sum()
        if index is None:
            index = int(probabilities[1] >= self.threshold) if self.class_1_threshold else int(probabilities.argmax())
        return self.labels[index], float(probabilities[index])


def qnn_provider(config):
    options = {
        "backend_path": config.get("qnn_library", "/usr/lib/libQnnHtp.so"),
        "offload_graph_io_quantization": "0",
    }
    if config.get("htp_performance_mode"):  # the NPU4 package was measured with sustained_high_performance
        options["htp_performance_mode"] = config["htp_performance_mode"]
    return [("QNNExecutionProvider", options)]


class WalkwayModel:
    def __init__(self, path):
        config = json.loads(path.read_text(encoding="utf-8"))
        self.version = config["model_version"]
        if not isinstance(self.version, str) or not 0 < len(self.version) <= 128:
            raise ValueError("A model_version of at most 128 characters is required")
        backend = config.get("backend", "qnn")
        if backend not in {"qnn", "cpu"}:
            raise ValueError("backend must be qnn or cpu")
        use_qnn = backend == "qnn"
        providers = qnn_provider(config) if use_qnn else ["CPUExecutionProvider"]
        self.gate = OnnxStage(config["stage1"], path.parent, providers, use_qnn, ("assessable", "unassessable"))
        self.passage = OnnxStage(config["stage2"], path.parent, providers, use_qnn, ("passable", "blocked"))
        if self.gate.source != "frame":
            raise ValueError("The first stage reads the camera frame")

    def predict(self, frame):
        # A chained second stage resizes the first stage's letterboxed RGB instead of the camera frame.
        chained = getattr(self.passage, "source", "frame") == "stage1_rgb"
        if chained:
            gate_rgb = self.gate.prepare_frame(frame)
            gate, gate_score = self.gate.classify(gate_rgb)
        else:
            gate, gate_score = self.gate.predict(frame)
        result = {"model_version": self.version, "stage1": gate, "stage1_score": gate_score, "verdict": "hold"}
        if gate == "unassessable" or gate_score < self.gate.minimum_confidence:
            return {**result, "reason": "unassessable" if gate == "unassessable" else "stage1_low_confidence"}
        if chained:
            passage, score = self.passage.classify(self.passage.prepare_rgb(gate_rgb))
        else:
            passage, score = self.passage.predict(frame)
        result.update(stage2=passage, stage2_score=score)
        if score < self.passage.minimum_confidence:
            return {**result, "reason": "stage2_low_confidence"}
        return {**result, "verdict": passage}


class CascadeModel:
    """Score-blending cascade from a `cascade.json` package (Rubik_Pi_3_NPU4_채택본/model, earlier Mix35).

    Same arithmetic as the package's inference.py: the RGB frame is letterboxed to 672x384 with Pillow
    (no upscaling, pad 114), each encoder gets a bilinear resize of it with ImageNet normalization, and the
    encoders run in parallel when parallel_workers > 1. QNN encoders are precompiled HTP context models whose
    .bin sits next to the .onnx; they run with sustained_high_performance unless the component says otherwise,
    the setting the NPU4 package was validated with. The gate blends channel 0 of the listed encoders and holds at or above its
    threshold; otherwise the passage blends channel 1 (already computed) and calls blocked at or above its
    threshold. Scores reported in [0, 1] are the logistic of the distance from each threshold, i.e. how far
    the decision sits on the chosen side; the raw blends are kept as gate_margin and passage_margin.
    """

    LETTERBOX = (672, 384)
    LABELS = ("passable", "blocked", "unassessable")

    def __init__(self, path):
        from concurrent.futures import ThreadPoolExecutor
        import hashlib

        import numpy as np
        import onnxruntime as ort

        self.np = np
        self.mean = np.array([.485, .456, .406], dtype=np.float32)
        self.std = np.array([.229, .224, .225], dtype=np.float32)
        config = json.loads(path.read_text(encoding="utf-8"))
        self.version = config.get("model_version") or config["scope"]["base"]["package_id"]
        if not isinstance(self.version, str) or not 0 < len(self.version) <= 128:
            raise ValueError("A model_version or package_id of at most 128 characters is required")
        self.gate, self.passage = config["gate"], config["passage"]
        self.refine = config.get("refine_gate")
        levels = {"basic": ort.GraphOptimizationLevel.ORT_ENABLE_BASIC, "all": ort.GraphOptimizationLevel.ORT_ENABLE_ALL}
        self.models = {}
        for component in config["models"]:
            model = path.parent / component["file"]
            with model.open("rb") as file:
                if hashlib.file_digest(file, "sha256").hexdigest() != component["sha256"]:
                    raise ValueError(f"Model digest failed: {component['name']}")
            options = ort.SessionOptions()
            options.intra_op_num_threads = component.get("threads", 3)
            options.inter_op_num_threads = 1
            options.log_severity_level = 3
            options.add_session_config_entry("session.intra_op.allow_spinning", "0")
            options.graph_optimization_level = levels[component.get("optimization", "basic")]
            provider = component.get("provider", "CPUExecutionProvider")
            providers = [provider]
            if provider == "QNNExecutionProvider":
                options.add_session_config_entry("session.disable_cpu_ep_fallback", "1")
                providers = qnn_provider({
                    "qnn_library": component.get("qnn_library", "/usr/lib/libQnnHtp.so"),
                    "htp_performance_mode": component.get("htp_performance_mode", "sustained_high_performance"),
                })
            session = ort.InferenceSession(str(model), sess_options=options, providers=providers)
            if session.get_providers()[0] != provider:
                raise RuntimeError(f"{provider} did not initialize for {model.name}")
            self.models[component["name"]] = (component, session, session.get_inputs()[0].name)
        for name, _ in [*self.gate["features"], *self.passage["features"], *(self.refine or {}).get("features", [])]:
            if name not in self.models:
                raise ValueError(f"Unknown model in cascade features: {name}")
        workers = config.get("parallel_workers", 1)
        self.pool = ThreadPoolExecutor(max_workers=workers, thread_name_prefix="cascade") if workers > 1 else None

    def _letterbox(self, image):
        from PIL import Image

        size = self.LETTERBOX
        if image.size == size:
            return image
        factor = min(size[0] / image.width, size[1] / image.height, 1.)
        shape = tuple(max(1, round(x * factor)) for x in image.size)
        frame = Image.new("RGB", size, (114,) * 3)
        frame.paste(image.resize(shape, Image.Resampling.BILINEAR), tuple((a - b) // 2 for a, b in zip(size, shape)))
        return frame

    def _tensor(self, frame, size, unit=False, crop=None):
        from PIL import Image

        np = self.np
        if crop is not None:
            frame = frame.crop(tuple(crop))
        rgb = np.asarray(frame.resize(tuple(size), Image.Resampling.BILINEAR), dtype=np.float32) / 255.
        if not unit:
            rgb = (rgb - self.mean) / self.std
        return np.ascontiguousarray(rgb.transpose(2, 0, 1)[None])

    def _linear(self, scores, parameters):
        np = self.np
        features = np.asarray(scores, dtype=np.float32)
        scale = np.asarray(parameters.get("scale", np.ones(len(features))), dtype=np.float32)
        center = np.asarray(parameters.get("center", np.zeros(len(features))), dtype=np.float32)
        z = np.clip((features - center) / scale, -12, 12)
        if "omega" in parameters:
            z = np.r_[z, np.cos(z @ np.asarray(parameters["omega"]) + parameters["phase"])]
        return float(z @ np.asarray(parameters["weights"]) + parameters.get("bias", 0.))

    def margins(self, image):
        """Return (hold, gate_margin, passage_margin or None) for an RGB Pillow image."""
        np = self.np
        master = self._letterbox(image.convert("RGB"))
        results, tensors = {}, {}

        def features(configs, parent):
            calls = []
            for name in dict.fromkeys(name for name, _ in configs if name not in results):
                component, session, input_name = self.models[name]
                key = (tuple(component["size"]), component.get("unit_rgb", False), parent.size, tuple(component.get("crop", ())))
                if key not in tensors:
                    tensors[key] = self._tensor(parent, key[0], key[1], key[3] or None)
                calls.append((name, session, input_name, tensors[key]))

            def invoke(call):
                name, session, input_name, value = call
                out = session.run(None, {input_name: value})[0]
                if out.shape != (1, 2) or not np.isfinite(out).all():
                    raise ValueError(f"Unexpected output in {name}: {out.shape}")
                return name, out[0]

            results.update(self.pool.map(invoke, calls) if self.pool else map(invoke, calls))
            return [results[name][channel] for name, channel in configs]

        gate = self.gate
        g = self._linear(features(gate["features"], master), gate)
        hold = g >= gate["threshold"]
        refine = self.refine
        if refine is not None and abs(g - gate["threshold"]) <= refine["band"]:
            score = self._linear(features(refine["features"], master), refine)
            hold = score >= refine["threshold"]
            g = gate["threshold"] + score - refine["threshold"]
        if hold:
            return True, g, None
        from PIL import Image

        upstream = master.resize(tuple(gate["upstream_size"]), Image.Resampling.BILINEAR) if gate.get("upstream_size") else master
        return False, g, self._linear(features(self.passage["features"], upstream), self.passage)

    def predict(self, frame):
        """Classify a BGR camera frame; the result has the same fields as WalkwayModel.predict."""
        from PIL import Image

        np = self.np
        hold, g, b = self.margins(Image.fromarray(np.ascontiguousarray(frame[:, :, ::-1])))

        def side(distance):  # logistic of the distance from a threshold, >= 0.5 on the chosen side
            return round(1 / (1 + math.exp(-min(abs(distance), 50))), 6)

        result = {"model_version": self.version, "gate_margin": round(g, 6),
                  "stage1_score": side(g - self.gate["threshold"])}
        if hold:
            return {**result, "stage1": "unassessable", "verdict": "hold", "reason": "unassessable"}
        passage = self.LABELS[int(b >= self.passage["threshold"])]
        return {**result, "stage1": "assessable", "passage_margin": round(b, 6), "stage2": passage,
                "stage2_score": side(b - self.passage["threshold"]), "verdict": passage}

    def close(self):
        if self.pool:
            self.pool.shutdown()


def load_model(path):
    """Open a model configuration: a cascade.json package (NPU4, Mix35) or a two-stage field configuration."""
    path = Path(path)
    config = json.loads(path.read_text(encoding="utf-8"))
    return CascadeModel(path) if "models" in config and "gate" in config else WalkwayModel(path)

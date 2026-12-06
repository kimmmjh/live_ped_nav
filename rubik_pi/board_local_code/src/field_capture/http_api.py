"""Small authenticated HTTP endpoints for the field board and receiver."""

from hmac import compare_digest
from http.server import BaseHTTPRequestHandler
import json
import os
import re
import shutil


def valid_token(value):
    return re.fullmatch(r"[!-~]{16,128}", value) is not None


class ApiError(Exception):
    def __init__(self, status, code):
        self.status = status
        self.code = code


class JsonHandler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(8)

    def authenticate(self, token):
        supplied = self.headers.get("Authorization", "").encode("utf-8")
        if not compare_digest(supplied, f"Bearer {token}".encode("utf-8")):
            raise ApiError(401, "unauthorized")

    def read_json(self, limit=4096):
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > limit:
                raise ApiError(413, "payload_too_large")
            if length <= 0 or self.headers.get_content_type() != "application/json":
                raise ValueError()
            body = json.loads(self.rfile.read(length))
            if not isinstance(body, dict):
                raise ValueError()
            return body
        except (ValueError, TimeoutError):
            raise ApiError(400, "invalid_json") from None

    def respond(self, status, body, content_type="application/json"):
        if content_type == "application/json":
            body = json.dumps(body, allow_nan=False, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def respond_file(self, path, content_type, filename):
        """Stream a file that may be too large to hold in memory."""
        with open(path, "rb") as source:
            size = os.fstat(source.fileno()).st_size
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(size))
            self.send_header("Content-Disposition", f'attachment; filename="{filename}"')
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.end_headers()
            shutil.copyfileobj(source, self.wfile, 1 << 20)

    def do_GET(self):
        self._dispatch()

    def do_POST(self):
        self._dispatch()

    def _dispatch(self):
        try:
            self.dispatch()
        except ApiError as error:
            self.respond(error.status, {"error": error.code})
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_request(self, code="-", size="-"):
        # Location updates are frequent. The request has no operational diagnostics.
        pass

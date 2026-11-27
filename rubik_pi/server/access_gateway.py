"""Authenticate public RUBIK API traffic before proxying the private API."""

import argparse
from base64 import b64encode
from contextlib import closing
import hashlib
from http.client import HTTPConnection, HTTPException
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import sqlite3
import sys
import time
from urllib.parse import urlsplit


TOKEN = re.compile(r"[0-9a-f]{64}")
READ_PATH = re.compile(r"/(?:health|signals/[0-9]+|places/search|routes)")
INVITE_SCRIPT = """
const button = document.querySelector('a');
const code = location.hash.slice(1);
if (/^[0-9a-f]{64}$/.test(code)) {
  button.href = 'intent://invite?code=' + code +
    '#Intent;scheme=live-ped-nav-field;package=com.ds08152.mobile.field;end';
  button.hidden = false;
} else {
  document.querySelector('p').textContent = '초대 링크를 다시 열어 주세요.';
}
"""
INVITE_PAGE = f"""<!doctype html><html lang="ko"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>RUBIK Pi 관리 앱 초대</title><h1>RUBIK Pi 관리 앱 초대</h1>
<p>관리 앱을 설치한 휴대폰에서 등록을 진행하세요.</p>
<a hidden>관리 앱 열기</a><script>{INVITE_SCRIPT}</script></html>"""
INVITE_SCRIPT_HASH = b64encode(hashlib.sha256(INVITE_SCRIPT.encode()).digest()).decode("ascii")


def digest(token):
    return hashlib.sha256(token.encode("ascii")).hexdigest()


class Credentials:
    def __init__(self, path):
        self.path = path
        with closing(self.connect()) as db, db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS read_keys (
                    digest TEXT PRIMARY KEY
                );
                CREATE TABLE IF NOT EXISTS enrollments (
                    id INTEGER PRIMARY KEY,
                    label TEXT NOT NULL,
                    invite_digest TEXT NOT NULL UNIQUE,
                    expires_at INTEGER NOT NULL,
                    device_digest TEXT UNIQUE,
                    revoked INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS apk_invites (
                    id INTEGER PRIMARY KEY,
                    label TEXT NOT NULL,
                    invite_digest TEXT NOT NULL UNIQUE,
                    closed_at INTEGER
                );
                CREATE TABLE IF NOT EXISTS apk_devices (
                    id INTEGER PRIMARY KEY,
                    invite_id INTEGER NOT NULL REFERENCES apk_invites(id),
                    device_digest TEXT NOT NULL UNIQUE,
                    registered_at INTEGER NOT NULL DEFAULT (unixepoch()),
                    revoked INTEGER NOT NULL DEFAULT 0
                );
            """)

    def connect(self):
        db = sqlite3.connect(self.path)
        db.execute("PRAGMA foreign_keys = ON")
        return db

    def set_read_key(self, token):
        if not TOKEN.fullmatch(token):
            raise ValueError("Expected 64 lowercase hexadecimal characters")
        with closing(self.connect()) as db, db:
            db.execute("DELETE FROM read_keys")
            db.execute("INSERT INTO read_keys VALUES (?)", (digest(token),))

    def permits_read(self, token):
        if not TOKEN.fullmatch(token):
            return False
        value = digest(token)
        with closing(self.connect()) as db:
            return db.execute("""
                SELECT EXISTS(SELECT 1 FROM read_keys WHERE digest = ?)
                       OR EXISTS(SELECT 1 FROM enrollments
                                 WHERE device_digest = ? AND revoked = 0)
                       OR EXISTS(SELECT 1 FROM apk_devices
                                 WHERE device_digest = ? AND revoked = 0)
            """, (value, value, value)).fetchone()[0] == 1

    def issue(self, label, hours):
        token = secrets.token_hex(32)
        with closing(self.connect()) as db, db:
            db.execute(
                "INSERT INTO enrollments (label, invite_digest, expires_at) VALUES (?, ?, ?)",
                (label, digest(token), int(time.time()) + 3600 * hours),
            )
        return token

    def redeem(self, invite, device):
        if not all(isinstance(value, str) and TOKEN.fullmatch(value) for value in (invite, device)):
            return False
        with closing(self.connect()) as db, db:
            db.execute("BEGIN IMMEDIATE")
            row = db.execute("""
                SELECT id, expires_at, device_digest, revoked FROM enrollments
                WHERE invite_digest = ?
            """, (digest(invite),)).fetchone()
            if row is None:
                return self.redeem_apk(db, digest(invite), digest(device))
            if row[3] or row[1] <= time.time():
                return False
            value = digest(device)
            if row[2] is not None:
                # The same device can retry if it didn't receive the first response.
                return secrets.compare_digest(row[2], value)
            try:
                db.execute("UPDATE enrollments SET device_digest = ? WHERE id = ?", (value, row[0]))
            except sqlite3.IntegrityError:
                return False
            return True

    def issue_apk(self, label):
        token = secrets.token_hex(32)
        with closing(self.connect()) as db, db:
            result = db.execute("INSERT INTO apk_invites (label, invite_digest) VALUES (?, ?)", (label, digest(token)))
            return result.lastrowid, token

    def redeem_apk(self, db, invite_digest, device_digest):
        invite = db.execute("SELECT id, closed_at FROM apk_invites WHERE invite_digest = ?", (invite_digest,)).fetchone()
        if invite is None:
            return False
        invite_id, closed_at = invite
        device = db.execute("SELECT invite_id, revoked FROM apk_devices WHERE device_digest = ?", (device_digest,)).fetchone()
        if device is not None:
            # A registered device can recover a lost registration response after the invite closes.
            return device == (invite_id, 0)
        if closed_at is not None:
            return False
        if db.execute("SELECT 1 FROM enrollments WHERE device_digest = ?", (device_digest,)).fetchone():
            return False
        db.execute("INSERT INTO apk_devices (invite_id, device_digest) VALUES (?, ?)", (invite_id, device_digest))
        return True

    def close_apk_invite(self, identity):
        with closing(self.connect()) as db, db:
            return db.execute("UPDATE apk_invites SET closed_at = coalesce(closed_at, unixepoch()) WHERE id = ?",
                              (identity,)).rowcount == 1

    def list_apk_invites(self):
        with closing(self.connect()) as db:
            return db.execute("""
                SELECT i.id, i.label, CASE WHEN i.closed_at IS NULL THEN 'open' ELSE 'closed' END,
                       COUNT(d.id) FROM apk_invites i
                LEFT JOIN apk_devices d ON d.invite_id = i.id
                GROUP BY i.id ORDER BY i.id
            """).fetchall()

    def list_apk_devices(self):
        with closing(self.connect()) as db:
            return db.execute("""
                SELECT id, invite_id, CASE WHEN revoked = 1 THEN 'revoked' ELSE 'registered' END,
                       datetime(registered_at, 'unixepoch', '+9 hours')
                FROM apk_devices ORDER BY id
            """).fetchall()

    def revoke_apk_device(self, identity):
        with closing(self.connect()) as db, db:
            return db.execute("UPDATE apk_devices SET revoked = 1 WHERE id = ?", (identity,)).rowcount == 1

    def list_devices(self):
        with closing(self.connect()) as db:
            return db.execute("""
                SELECT id, label, CASE WHEN revoked THEN 'revoked'
                    WHEN device_digest IS NOT NULL THEN 'registered'
                    WHEN expires_at <= unixepoch() THEN 'expired' ELSE 'pending' END
                FROM enrollments ORDER BY id
            """).fetchall()

    def revoke(self, identity):
        with closing(self.connect()) as db, db:
            return db.execute("UPDATE enrollments SET revoked = 1 WHERE id = ?", (identity,)).rowcount == 1


class GatewayHandler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(20)
        super().setup()

    def log_message(self, *_):
        pass

    def reply(self, status, body, content_type="application/json; charset=utf-8", headers=()):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Content-Type-Options", "nosniff")
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def json_reply(self, status, payload):
        self.reply(status, json.dumps(payload, ensure_ascii=False).encode())

    def request_path(self):
        if self.path.startswith("/") and not self.path.startswith("//"):
            return self.path.partition("?")[0]
        return ""

    def do_GET(self):
        path = self.request_path()
        if path == "/invite":
            self.reply(200, INVITE_PAGE.encode(), "text/html; charset=utf-8", (
                ("Content-Security-Policy", f"default-src 'none'; script-src 'sha256-{INVITE_SCRIPT_HASH}'; frame-ancestors 'none'"),
            ))
            return
        if not READ_PATH.fullmatch(path):
            self.json_reply(404, {"error": "요청 경로를 찾을 수 없습니다."})
            return
        scheme, _, token = self.headers.get("Authorization", "").partition(" ")
        if scheme.lower() != "bearer" or not self.server.credentials.permits_read(token):
            self.json_reply(401, {"error": "이 앱의 서버 접근 권한이 필요합니다."})
            return
        with closing(HTTPConnection("127.0.0.1", self.server.upstream_port, timeout=35)) as upstream:
            try:
                upstream.request("GET", self.path)
                response = upstream.getresponse()
                body = response.read()
            except (HTTPException, OSError):
                self.json_reply(502, {"error": "API 서버에 연결할 수 없습니다."})
                return
        retry = response.getheader("Retry-After", "")
        headers = (("Retry-After", retry),) if retry.isascii() and retry.isdecimal() else ()
        self.reply(response.status, body, headers=headers)

    def do_POST(self):
        if self.request_path() == "/crossing-options":
            scheme, _, token = self.headers.get("Authorization", "").partition(" ")
            if scheme.lower() != "bearer" or not self.server.credentials.permits_read(token):
                self.json_reply(401, {"error": "이 앱의 서버 접근 권한이 필요합니다."})
                return
            length = self.headers.get("Content-Length", "")
            if not re.fullmatch(r"[0-9]{1,7}", length) or not 0 < int(length) <= 1_000_000:
                self.json_reply(413, {"error": "요청 크기가 올바르지 않습니다."})
                return
            try:
                payload = self.rfile.read(int(length))
                if len(payload) != int(length):
                    self.json_reply(400, {"error": "요청 본문이 불완전합니다."})
                    return
                with closing(HTTPConnection("127.0.0.1", self.server.upstream_port, timeout=35)) as upstream:
                    upstream.request("POST", "/crossing-options", body=payload,
                                     headers={"Content-Type": "application/json"})
                    response = upstream.getresponse()
                    body = response.read()
            except (HTTPException, OSError):
                self.json_reply(502, {"error": "API 서버에 연결할 수 없습니다."})
                return
            self.reply(response.status, body)
            return
        if self.request_path() != "/v1/invites/redeem":
            self.json_reply(404, {"error": "요청 경로를 찾을 수 없습니다."})
            return
        length = self.headers.get("Content-Length", "")
        if not re.fullmatch(r"[0-9]{1,4}", length) or not 0 < int(length) <= 512:
            self.json_reply(400, {"error": "초대 요청이 올바르지 않습니다."})
            return
        try:
            data = json.loads(self.rfile.read(int(length)))
        except (UnicodeError, ValueError):
            data = None
        if not isinstance(data, dict) or not self.server.credentials.redeem(data.get("code"), data.get("device")):
            self.json_reply(403, {"error": "사용할 수 없는 초대 코드입니다."})
            return
        self.json_reply(200, {"ok": True})


class Gateway(ThreadingHTTPServer):
    def __init__(self, address, credentials, upstream_port=8000):
        self.credentials = credentials
        self.upstream_port = upstream_port
        super().__init__(address, GatewayHandler)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("serve")
    commands.add_parser("set-read-key")
    commands.add_parser("list")
    commands.add_parser("list-apk-invites")
    commands.add_parser("list-apk-devices")
    apk_issue = commands.add_parser("issue-apk")
    apk_issue.add_argument("label")
    apk_close = commands.add_parser("close-apk-invite")
    apk_close.add_argument("id", type=int)
    apk_revoke = commands.add_parser("revoke-apk-device")
    apk_revoke.add_argument("id", type=int)
    issue = commands.add_parser("issue")
    issue.add_argument("--origin", required=True)
    issue.add_argument("--hours", type=int, default=24)
    issue.add_argument("label")
    revoke = commands.add_parser("revoke")
    revoke.add_argument("id", type=int)
    args = parser.parse_args()
    credentials = Credentials(args.db)

    if args.command == "serve":
        with Gateway(("127.0.0.1", 8001), credentials) as server:
            server.serve_forever()
    elif args.command == "set-read-key":
        try:
            credentials.set_read_key(sys.stdin.readline().strip())
        except ValueError as error:
            parser.error(str(error))
    elif args.command == "issue":
        origin = urlsplit(args.origin)
        if (origin.scheme != "https" or not origin.hostname or origin.username or origin.password
                or origin.path not in ("", "/") or origin.query or origin.fragment or args.hours < 1):
            parser.error("Enter an HTTPS origin and a positive expiry in hours")
        token = credentials.issue(args.label, args.hours)
        print(f"{args.origin.rstrip('/')}/invite#{token}")
    elif args.command == "list":
        for row in credentials.list_devices():
            print(*row, sep="\t")
    elif args.command == "issue-apk":
        identity, token = credentials.issue_apk(args.label)
        print(f"{identity}\t{token}")
    elif args.command == "list-apk-invites":
        for row in credentials.list_apk_invites():
            print(*row, sep="\t")
    elif args.command == "list-apk-devices":
        for row in credentials.list_apk_devices():
            print(*row, sep="\t")
    elif args.command == "close-apk-invite":
        if not credentials.close_apk_invite(args.id):
            parser.error("No APK invite with that ID")
    elif args.command == "revoke-apk-device":
        if not credentials.revoke_apk_device(args.id):
            parser.error("No APK device with that ID")
    elif not credentials.revoke(args.id):
        parser.error("No registration with that ID")


if __name__ == "__main__":
    main()

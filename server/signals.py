"""Local mobile signal proxy. Run from repository root: python -m server.signals."""
from contextlib import closing
import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import secrets
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs
from server.subway import SubwayService
from server.places import PlaceService
from server.remote_walkability import RemoteWalkability
from server.routing import DEFAULT_DB, RouteService, check_road_database
from server.walkability import WalkabilityError, WalkabilityStore, network_sha256, valid_secret
from server.walkability_match import seoul_exclusion_links

from dotenv import load_dotenv
from demos.live_signal_map import Client, DataError, SIGNAL_URL, signal_snapshot

ROOT = Path(__file__).resolve().parents[1]
KST = timezone(timedelta(hours=9), 'KST')


def invalid_snapshot(snapshot):
    """Match the mobile invalid-data label; absent/expired signals are not invalid."""
    for signal in snapshot['signals']:
        age = snapshot['data_age_seconds']
        remaining = signal['remaining_seconds']
        raw = signal.get('raw_state')
        if signal.get('invalid_time'):
            return True
        if age is None or not math.isfinite(age) or age < 0:
            return True
        if remaining is not None and (not math.isfinite(remaining) or remaining < 0):
            return True
        if raw not in (None, '', 'protected-Movement-Allowed', 'permissive-Movement-Allowed', 'stop-And-Remain'):
            return True
    return False


def cache_lifetime(row, now):
    snapshot = signal_snapshot(row, now, 30)
    signals = snapshot['signals']
    if invalid_snapshot(snapshot):
        return 7
    if not snapshot['fresh'] or not signals or any(s['status'] == 'unknown' for s in signals):
        return 2
    boundaries = [s['remaining_seconds'] for s in signals if s['remaining_seconds'] is not None]
    return max(1, min([10, 30 - snapshot['data_age_seconds']] + boundaries))


class SignalService:
    """One process shares cached results and upstream cooldown across all phones."""
    def __init__(self, client, ids, mock=False, clock=time.time, *, calls_for_day=None):
        self.client, self.ids, self.mock = client, set(ids), mock
        self.clock = clock
        self._daily_calls = (None, 0)
        self.calls_for_day = calls_for_day
        self.cache = {}
        self.cache_until = {}
        self.blocked_until = 0
        self.lock = threading.Lock()

    def _fetch(self, identity):
        day = datetime.fromtimestamp(self.clock(), KST).date()
        previous_day, count = self._daily_calls
        self._daily_calls = (day, count + 1 if day == previous_day else 1)
        return self.client.fetch(SIGNAL_URL, identity)

    def _count_on(self, day):
        if self.mock:
            return 0
        if self.calls_for_day is not None:
            return self.calls_for_day(day)
        counted_day, calls = self._daily_calls
        return calls if counted_day == day else 0

    @property
    def calls(self):
        return self._count_on(datetime.fromtimestamp(self.clock(), KST).date())

    def get(self, identity):
        if identity not in self.ids:
            return 404, {'error': '저장된 교차로가 아닙니다.'}
        with self.lock:
            now = self.clock()
            cached = self.cache.get(identity)
            if cached and now < self.cache_until.get(identity, 0):
                code, body = cached[1:]
                if code != 200:
                    return code, body
                row = body
            else:
                if now < self.blocked_until:
                    retry = math.ceil(self.blocked_until - now)
                    return 429, {'error': f'신호 API 재호출까지 {retry}초 대기 중입니다.',
                                 'retry_after': retry}
                if self.mock:
                    row = {'trsmUtcTime': now * 1000, 'ntPdsgStatNm': 'stop-And-Remain',
                           'ntPdsgRmdrCs': 200, 'etPdsgStatNm': 'protected-Movement-Allowed',
                           'etPdsgRmdrCs': 150}
                else:
                    try:
                        row = self._fetch(identity)
                        # Retry invalid data once immediately, without serving the bad cache.
                        # Keep this bounded if the upstream repeatedly sends the same bad row.
                        if invalid_snapshot(signal_snapshot(row, self.clock(), 30)):
                            row = self._fetch(identity)
                    except DataError as error:
                        retry = max(10, error.retry_after)
                        # Do not forward upstream text or request URLs to the mobile app.
                        body = {'error': '신호 API 호출 제한입니다.' if error.retry_after else
                                '신호를 가져오지 못했습니다. 서버 설정 또는 API 상태를 확인하세요.',
                                'retry_after': math.ceil(retry)}
                        code = 429 if error.retry_after else 502
                        self.blocked_until = self.clock() + retry
                        self.cache[identity] = (self.clock(), code, body)
                        self.cache_until[identity] = self.clock() + retry
                        return code, body
                now = self.clock()
                self.cache[identity] = (now, 200, row)
                self.cache_until[identity] = now + cache_lifetime(row, now)
                # Rapid taps across different intersections cannot burst upstream requests.
                self.blocked_until = now + 1
            return 200, {'id': identity, 'mock': self.mock, 'server_time': self.clock(),
                         'max_age_seconds': 30, **signal_snapshot(row, self.clock(), 30)}

    def stats(self):
        # Reading these counters must never trigger an upstream request.
        day = datetime.fromtimestamp(self.clock(), KST).date()
        try:
            calls = self._count_on(day)
        except DataError:
            calls = None
        return {'ok': True, 'mock': self.mock, 'api_calls': calls, 'api_calls_day': day.isoformat()}


def make_handler(service, places=None, routing=None, subway=None, *, walkability=None, snapshot_source=None, upload_token=None, read_proxy_token=None):
    snapshot_source = snapshot_source if snapshot_source is not None else walkability

    class Handler(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def setup(self):
            super().setup()
            self.connection.settimeout(20)

        def handle(self):
            try:
                super().handle()
            except ConnectionError:
                pass  # Client closed while sending or waiting for a response.

        def permits(self, expected):
            scheme, _, token = self.headers.get('Authorization', '').partition(' ')
            return (expected is not None and scheme.lower() == 'bearer' and valid_secret(token)
                    and secrets.compare_digest(token, expected))

        def reply(self, code, body):
            data = json.dumps(body, ensure_ascii=False).encode()
            headers = [('Retry-After', str(body['retry_after']))] if body.get('retry_after') else []
            self.reply_bytes(code, data, headers)

        def reply_bytes(self, code, data, headers=(), cache_control='no-store'):
            self.send_response(code)
            if code != 304:
                self.send_header('Content-Type', 'application/json; charset=utf-8')
                self.send_header('Content-Length', str(len(data)))
            self.send_header('Cache-Control', cache_control)
            for name, value in headers:
                self.send_header(name, value)
            if getattr(self, 'close_connection', False):
                self.send_header('Connection', 'close')
            self.end_headers()
            if code != 304:
                self.wfile.write(data)

        def observation_request(self):
            length = self.headers.get('Content-Length', '')
            if not re.fullmatch(r'[0-9]{1,5}', length) or not 0 < int(length) <= 16_384:
                self.close_connection = True
                return 413, {'error': 'invalid_content_length'}
            try:
                payload = self.rfile.read(int(length))
                if len(payload) != int(length):
                    raise OSError
            except OSError:
                self.close_connection = True
                return 400, {'error': 'invalid_json'}
            if not self.permits(upload_token):
                return 401, {'error': 'upload_auth_required'}
            if walkability is None:
                return 503, {'error': 'walkability_unavailable'}
            try:
                event = json.loads(payload)
            except (UnicodeError, ValueError, RecursionError):
                return 400, {'error': 'invalid_json'}
            try:
                return walkability.record(event)
            except WalkabilityError as error:
                return error.status, {'error': error.code}
            except (OSError, sqlite3.Error, ValueError):
                return 503, {'error': 'walkability_unavailable'}

        def open_or_permits(self, expected):
            # Without a configured read token the server is public (direct app connection).
            return expected is None or self.permits(expected)

        def viewport_request(self, query):
            if not self.open_or_permits(read_proxy_token):
                return 401, {'error': 'read_auth_required'}
            if walkability is None:
                return 503, {'error': 'walkability_unavailable'}
            try:
                return 200, walkability.viewport(query)
            except WalkabilityError as error:
                return error.status, {'error': error.code}
            except (OSError, sqlite3.Error, ValueError):
                return 503, {'error': 'walkability_unavailable'}

        def walkability_snapshot_request(self, requested_network):
            if snapshot_source is None:
                self.reply(404, {'error': 'walkability_unsupported'})
                return
            if not self.open_or_permits(read_proxy_token):
                self.reply(401, {'error': 'read_auth_required'})
                return
            try:
                document = snapshot_source.snapshot_document(requested_network)
            except (OSError, sqlite3.Error, ValueError):
                self.reply(503, {'error': 'walkability_unavailable'})
                return
            data = json.dumps(document, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
            etag = f'"{hashlib.sha256(data).hexdigest()}"'
            candidates = (tag.strip().removeprefix('W/') for tag in self.headers.get('If-None-Match', '').split(','))
            code = 304 if any(tag in ('*', etag) for tag in candidates) else 200
            self.reply_bytes(code, data, [('ETag', etag)], cache_control='private, no-cache')

        def do_POST(self):
            if self.path == '/v1/observations':
                self.reply(*self.observation_request())
                return
            try:
                length=int(self.headers.get('Content-Length','0'))
                if urlsplit(self.path).path!='/crossing-options' or not routing:
                    self.close_connection = True
                    code,body=404,{'error':'지원하지 않는 요청입니다.'}
                elif not 0<length<=1000000:
                    self.close_connection = True
                    code,body=413,{'error':'요청 크기가 올바르지 않습니다.'}
                else:
                    payload = self.rfile.read(length)
                    if len(payload) != length:
                        raise OSError
                    code,body=routing.crossing_options(json.loads(payload))
            except (ValueError, TypeError, OSError):
                self.close_connection = True
                code,body=400,{'error':'요청 형식이 올바르지 않습니다.'}
            self.reply(code, body)

        def do_GET(self):
            path = urlsplit(self.path).path
            match = re.fullmatch(r'/signals/(\d+)', path)
            if path == '/health':
                code, body = 200, service.stats()
            elif path == '/routes':
                code, body = routing.get(parse_qs(urlsplit(self.path).query)) if routing else (503, {'error': '경로 검색 설정이 없습니다.'})
            elif path == '/v1/walkability':
                code, body = self.viewport_request(parse_qs(urlsplit(self.path).query, keep_blank_values=True))
            elif path == '/v1/walkability/snapshot':
                requested_network = parse_qs(urlsplit(self.path).query).get('network_sha256', [None])[0]
                self.walkability_snapshot_request(requested_network)
                return
            elif path == '/subway/arrivals':
                station = parse_qs(urlsplit(self.path).query).get('station', [''])[0]
                code, body = subway.get(station) if subway else (503, {'error': '지하철 조회를 사용할 수 없습니다.'})
            elif path == '/places/search':
                query = parse_qs(urlsplit(self.path).query).get('q', [''])[0]
                code, body = places.search(query) if places else (503, {'error': '장소 검색 설정이 없습니다.'})
            elif match:
                code, body = service.get(match[1])
            else:
                code, body = 404, {'error': '경로를 찾을 수 없습니다.'}
            self.reply(code, body)

        def log_message(self, *_):
            pass  # Avoid recording client query strings in logs.
    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8000)
    parser.add_argument('--mock', action='store_true', help='Synthetic data, no upstream API calls')
    parser.add_argument('--road-db', type=Path, default=DEFAULT_DB)
    parser.add_argument('--walkability-db', type=Path, help='Separate SQLite database for completed field sessions and link states')
    parser.add_argument('--walkability-footbridges', type=Path, help='Seoul OA-21210 JSON exclusion inventory')
    parser.add_argument('--walkability-underpasses', type=Path, help='Seoul OA-21213 JSON exclusion inventory')
    args = parser.parse_args()
    load_dotenv(ROOT / '.env')
    key = os.getenv('TDATA_SIGNAL_API_KEY') or os.getenv('API_KEY')
    if not args.mock and not key:
        parser.error('루트 .env에 TDATA_SIGNAL_API_KEY 또는 API_KEY가 필요합니다.')
    upload_token = os.environ.get('RUBIK_FIELD_UPLOAD_TOKEN')
    read_proxy_token = os.environ.get('RUBIK_WALKABILITY_READ_PROXY_TOKEN')
    try:
        check_road_database(args.road_db)
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.error(f'Cannot use the walking network database: {error}')
    walkability = None
    if args.walkability_db:
        # Optional: set it only behind an authenticating gateway; unset means public reads.
        if read_proxy_token is not None and not valid_secret(read_proxy_token):
            parser.error('RUBIK_WALKABILITY_READ_PROXY_TOKEN must be 16-128 printable characters')
        if upload_token is not None and (not valid_secret(upload_token) or upload_token == read_proxy_token):
            parser.error('Set a separate RUBIK_FIELD_UPLOAD_TOKEN to enable board uploads')
        if not (args.walkability_footbridges and args.walkability_underpasses):
            parser.error('--walkability-db requires both the footbridge and underpass exclusion inventories')
        try:
            excluded_links = [*seoul_exclusion_links(args.walkability_footbridges),
                              *seoul_exclusion_links(args.walkability_underpasses)]
            walkability = WalkabilityStore(args.walkability_db, args.road_db, excluded_links=excluded_links)
        except (OSError, ValueError, KeyError, TypeError, sqlite3.Error) as error:
            parser.error(f'Cannot open the walkability inventories or database: {error}')
    snapshot_source = walkability
    remote_url = os.getenv('RUBIK_WALKABILITY_SNAPSHOT_URL')
    if remote_url:
        if walkability is not None:
            parser.error('Choose either --walkability-db or RUBIK_WALKABILITY_SNAPSHOT_URL')
        remote_token = os.getenv('RUBIK_WALKABILITY_UPSTREAM_TOKEN')
        if ((remote_token is not None and not valid_secret(remote_token))
                or (read_proxy_token is not None and not valid_secret(read_proxy_token))
                or (remote_token and not read_proxy_token)):
            parser.error('Configure RUBIK_WALKABILITY_UPSTREAM_TOKEN and RUBIK_WALKABILITY_READ_PROXY_TOKEN')
        try:
            with closing(sqlite3.connect(f'{args.road_db.resolve().as_uri()}?mode=ro', uri=True)) as network:
                snapshot_source = RemoteWalkability(remote_url, remote_token, network_sha256(network))
        except (ValueError, sqlite3.Error) as error:
            parser.error(str(error))
    catalog = json.loads((ROOT / 'mobile/assets/intersections.json').read_text(encoding='utf-8'))
    client = Client(key, None)
    service = SignalService(client, [row['id'] for row in catalog['locations']], mock=args.mock,
                            calls_for_day=getattr(client, 'calls_on', None))
    places = PlaceService(os.getenv('NAVER_SEARCH_CLIENT_ID'), os.getenv('NAVER_SEARCH_CLIENT_SECRET'))
    subway = None if args.mock else SubwayService(os.getenv('SEOUL_SUBWAY_API_KEY'))
    server = ThreadingHTTPServer((args.host, args.port), make_handler(
        service, None if args.mock else places, RouteService(args.road_db, snapshot_source), subway,
        walkability=walkability, snapshot_source=snapshot_source, upload_token=upload_token if walkability else None,
        read_proxy_token=read_proxy_token if snapshot_source else None))
    print(f'Signal proxy http://{args.host}:{server.server_port} (mock={args.mock})', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        service.client.session.close()
        places.session.close()


if __name__ == '__main__':
    main()

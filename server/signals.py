"""Local mobile signal proxy. Run from repository root: python -m server.signals."""
import argparse
from datetime import datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs
from server.places import PlaceService
from server.routing import RouteService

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
        if raw not in (None, '', 'protected-Movement-Allowed', 'stop-And-Remain'):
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


def make_handler(service, places=None, routing=None):
    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            try:
                length=int(self.headers.get('Content-Length','0'))
                if urlsplit(self.path).path!='/crossing-options' or not routing:
                    code,body=404,{'error':'지원하지 않는 요청입니다.'}
                elif not 0<length<=1000000:
                    code,body=413,{'error':'요청 크기가 올바르지 않습니다.'}
                else:
                    code,body=routing.crossing_options(json.loads(self.rfile.read(length)))
            except (ValueError,TypeError):
                code,body=400,{'error':'요청 형식이 올바르지 않습니다.'}
            data=json.dumps(body,ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header('Content-Type','application/json; charset=utf-8')
            self.send_header('Content-Length',str(len(data)))
            self.end_headers();self.wfile.write(data)

        def do_GET(self):
            path = urlsplit(self.path).path
            match = re.fullmatch(r'/signals/(\d+)', path)
            if path == '/health':
                code, body = 200, service.stats()
            elif path == '/routes':
                code, body = routing.get(parse_qs(urlsplit(self.path).query)) if routing else (503, {'error': '경로 검색 설정이 없습니다.'})
            elif path == '/places/search':
                query = parse_qs(urlsplit(self.path).query).get('q', [''])[0]
                code, body = places.search(query) if places else (503, {'error': '장소 검색 설정이 없습니다.'})
            elif match:
                code, body = service.get(match[1])
            else:
                code, body = 404, {'error': '경로를 찾을 수 없습니다.'}
            data = json.dumps(body, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(data)))
            if body.get('retry_after'):
                self.send_header('Retry-After', str(body['retry_after']))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass  # Avoid recording client query strings in logs.
    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host', default='127.0.0.1')
    parser.add_argument('--port', type=int, default=8000)
    parser.add_argument('--mock', action='store_true', help='Synthetic data, no upstream API calls')
    args = parser.parse_args()
    load_dotenv(ROOT / '.env')
    key = os.getenv('TDATA_SIGNAL_API_KEY') or os.getenv('API_KEY')
    if not args.mock and not key:
        parser.error('루트 .env에 TDATA_SIGNAL_API_KEY 또는 API_KEY가 필요합니다.')
    catalog = json.loads((ROOT / 'mobile/assets/intersections.json').read_text())
    client = Client(key, None)
    service = SignalService(client, [row['id'] for row in catalog['locations']], mock=args.mock,
                            calls_for_day=getattr(client, 'calls_on', None))
    places = PlaceService(os.getenv('NAVER_SEARCH_CLIENT_ID'), os.getenv('NAVER_SEARCH_CLIENT_SECRET'))
    server = ThreadingHTTPServer((args.host, args.port), make_handler(service, None if args.mock else places, RouteService()))
    print(f'Signal proxy http://{args.host}:{args.port} (mock={args.mock})', flush=True)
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

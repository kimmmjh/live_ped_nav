"""Local T-Data signal + intersection-location demo. Run with --help."""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import threading
import time
from urllib.parse import quote
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import requests
from dotenv import load_dotenv
if __package__:
    from .live_ped_signal_demo import DIRECTIONS, SIGNAL_URL, normalize_data
else:
    from live_ped_signal_demo import DIRECTIONS, SIGNAL_URL, normalize_data

ROOT = Path(__file__).resolve().parents[1]
MAP_URL = 'https://t-data.seoul.go.kr/apig/apiman-gateway/tapi/v2xCrossroadMapInformation/1.0'
MAX_SIGNAL_SECONDS = 600  # Application sanity limit, not a published T-Data maximum.
STATES = {'protected-Movement-Allowed': 'green', 'stop-And-Remain': 'red'}
# Observed in the Seoul pedestrian feed. Its local display meaning is still unverified.
UNMAPPED_PEDESTRIAN_STATE = 'permissive-Movement-Allowed'


class DataError(Exception):
    def __init__(self, message, retry_after=0):
        super().__init__(message)
        self.retry_after = retry_after


class MissingIntersectionData(DataError):
    pass


def finite(value):
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (TypeError, ValueError):
        return None


def location_from_row(row):
    lat, lon = finite(row.get('mapCtptIntLat')), finite(row.get('mapCtptIntLot'))
    if lat is None or lon is None or not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise DataError('교차로 좌표가 없거나 WGS84 범위를 벗어납니다. 좌표를 추측하지 않습니다.')
    return {'id': str(row['itstId']), 'name': row.get('itstNm') or str(row['itstId']),
            'latitude': lat, 'longitude': lon, 'kind': 'intersection_center'}


def signal_snapshot(row, now, max_age):
    # Official current-info API: UTC epoch milliseconds; remaining values are 1/10s.
    stamp = finite(row.get('trsmUtcTime'))
    timestamp = stamp / 1000 if stamp is not None else None
    age = now - timestamp if timestamp is not None else None
    fresh = age is not None and 0 <= age <= max_age
    signals = []
    for direction in DIRECTIONS:
        raw_state = row.get(f'{direction}PdsgStatNm')
        if raw_state is not None and not isinstance(raw_state, str):
            raw_state = 'unsupported'
        raw_duration = row.get(f'{direction}PdsgRmdrCs')
        if raw_state in (None, '') and raw_duration in (None, ''):
            continue
        raw_remaining = finite(raw_duration)
        invalid_time = raw_duration not in (None, '') and (
            raw_remaining is None or not 0 <= raw_remaining <= MAX_SIGNAL_SECONDS * 10)
        remaining = max(0, raw_remaining / 10 - age) if fresh and raw_remaining is not None and raw_remaining >= 0 else None
        known = raw_state in STATES
        status = STATES[raw_state] if not invalid_time and fresh and known and (remaining is None or remaining > 0) else 'unknown'
        signals.append({'direction': direction, 'status': status, 'raw_state': raw_state,
                        'invalid_time': invalid_time, 'remaining_seconds': remaining if known and not invalid_time else None})
    return {'observed_at': timestamp, 'data_age_seconds': age,
            'fresh': fresh, 'signals': signals}


class Client:
    def __init__(self, signal_key, map_key, cache_dir=None, catalog=None):
        self.catalog = catalog
        self.signal_key = signal_key
        self.map_key = map_key
        self.session = requests.Session()
        self.cache_file = None
        self.map_cache = {}
        if cache_dir is not None and map_key:
            fingerprint = hashlib.sha256(map_key.encode()).hexdigest()[:16]
            self.cache_file = Path(cache_dir) / f'map-{fingerprint}.json'
            try:
                self.map_cache = json.loads(self.cache_file.read_text())
                if not isinstance(self.map_cache, dict):
                    self.map_cache = {}
            except (OSError, ValueError):
                pass

    def save_map_cache(self):
        if self.cache_file is not None:
            self.cache_file.parent.mkdir(parents=True, exist_ok=True)
            temporary = self.cache_file.with_suffix('.tmp')
            temporary.write_text(json.dumps(self.map_cache, ensure_ascii=False))
            temporary.replace(self.cache_file)

    def fetch(self, url, intersection):
        if url == MAP_URL:
            if self.catalog is not None:
                location = self.catalog.get(intersection)
                if location is None:
                    raise DataError(f'저장된 위치 파일에 교차로 {intersection}이 없습니다. 위치 API는 호출하지 않습니다.')
                row = {'itstId': intersection, 'itstNm': location.get('name'),
                       'mapCtptIntLat': location.get('latitude'), 'mapCtptIntLot': location.get('longitude')}
                location_from_row(row)
                return row
            cached = self.map_cache.get('locations', {}).get(intersection)
            if cached and time.time() - cached['fetched_at'] < 86400:
                return cached['row']
            # Legacy global cooldowns lack an intersection ID and cannot establish
            # whether a different intersection was rejected by the server.
            cooldown = self.map_cache.get('cooldowns', {}).get(intersection, {})
            until = cooldown.get('retry_until', 0)
            if until > time.time():
                message = cooldown.get('retry_message', '위치 API 재호출 대기 중')
                raise DataError(f'[로컬 대기 · 교차로 {intersection}] {message}', until-time.time())
            key = self.map_key
        elif url == SIGNAL_URL:
            key = self.signal_key
        else:
            raise DataError('지원하지 않는 T-Data API입니다.')
        if not key:
            raise DataError('해당 API의 인증키가 설정되지 않았습니다.')
        try:
            request_url = f'{url}?apikey={quote(key, safe="")}'
            response = self.session.get(request_url, params={'itstId': intersection,
                'type': 'json', 'pageNo': 1, 'numOfRows': 1000}, timeout=10)
            if response.status_code == 429:
                try:
                    details = response.json()
                    if not isinstance(details, dict): details = {}
                except ValueError:
                    details = {}
                header_values = str(response.headers.get('Retry-After', '')).split(',')
                retry = max([60, finite(details.get('retryAfterSeconds')) or 0] +
                            [finite(v.strip()) or 0 for v in header_values])
                message = 'T-Data HTTP 429: 호출 제한입니다.'
                if details.get('code') == 'V2X_REPEAT_CALL_LIMIT':
                    message = '교차로 Map API는 최근 호출 후 6시간 동안 재호출할 수 없습니다.'
                    available = str(details.get('nextCallAvailableAt', ''))
                    if available: message += f' 다음 호출 가능 시각(KST): {available}'
                if url == MAP_URL:
                    self.map_cache.setdefault('cooldowns', {})[intersection] = {
                        'retry_until': time.time()+retry, 'retry_message': message}
                    self.map_cache.pop('retry_until', None)
                    self.map_cache.pop('retry_message', None)
                    self.save_map_cache()
                raise DataError(f'[실제 API 응답 · 교차로 {intersection}] {message}', retry)
            if response.status_code != 200:
                raise DataError(f'T-Data HTTP {response.status_code}: 활용 신청·호출 한도를 확인하세요.')
            payload = response.json()
        except requests.RequestException:
            # Never expose requests exception strings: they include the API key URL.
            raise DataError('T-Data 연결 실패 또는 시간 초과') from None
        except ValueError:
            raise DataError('T-Data에서 JSON이 아닌 응답을 반환했습니다.') from None
        rows = [r for r in normalize_data(payload) if isinstance(r, dict) and str(r.get('itstId')) == intersection]
        if not rows:
            raise MissingIntersectionData(f'교차로 {intersection}의 응답이 없습니다.')
        # Ignore other intersections even if the API ignores its filter.
        row = max(rows, key=lambda r: finite(r.get('trsmUtcTime')) or 0)
        if url == MAP_URL:
            location_from_row(row)
            self.map_cache.setdefault('locations', {})[intersection] = {'row': row, 'fetched_at': time.time()}
            self.save_map_cache()
        return row


class Demo:
    def __init__(self, client, intersection, interval=10, max_age=30, max_calls=100, mock=False):
        self.client, self.intersection = client, intersection
        self.interval, self.max_age, self.max_calls, self.mock = interval, max_age, max_calls, mock
        self.lock = threading.Lock()
        self.calls = 0
        self.next_poll = 0
        self.row = None
        self.error = None
        self.location = None

    def snapshot(self):
        with self.lock:
            # Browser requests share this cache; no browser = no upstream polling.
            if time.monotonic() >= self.next_poll:
                retry_after = self.interval
                self.next_poll = time.monotonic() + self.interval
                if self.mock:
                    self.location = {'id': 'MOCK', 'name': '합성 신호 예시 (실제 신호 아님)',
                                     'latitude': 37.599055, 'longitude': 127.0344679, 'kind': 'intersection_center'}
                    self.row = {'trsmUtcTime': time.time() * 1000, 'etPdsgStatNm': 'stop-And-Remain', 'etPdsgRmdrCs': 250}
                    self.error = None
                elif self.calls >= self.max_calls:
                    self.error = '이번 실행의 API 호출 한도에 도달했습니다. 데모를 종료하거나 다시 실행하세요.'
                else:
                    try:
                        if self.location is None:
                            self.calls += 1
                            self.location = location_from_row(self.client.fetch(MAP_URL, self.intersection))
                        if self.calls >= self.max_calls:
                            raise DataError('이번 실행의 API 호출 한도에 도달했습니다.')
                        self.calls += 1
                        self.row = self.client.fetch(SIGNAL_URL, self.intersection)
                        self.error = None
                    except DataError as error:
                        self.error = str(error)
                        retry_after = max(retry_after, error.retry_after)
                self.next_poll = time.monotonic() + retry_after
            now = time.time()
            result = signal_snapshot(self.row or {}, now, self.max_age)
            if self.error:
                result['fresh'] = False
                for signal in result['signals']:
                    signal.update(status='unknown', remaining_seconds=None)
            return {**result, 'location': self.location, 'error': self.error, 'mock': self.mock,
                    'server_time': now, 'max_age_seconds': self.max_age,
                    'poll_interval_seconds': self.interval, 'api_calls': self.calls,
                    'max_calls': self.max_calls}


def handler_for(demo):
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == '/':
                data = Path(__file__).with_name('signal_map.html').read_bytes()
                content_type = 'text/html; charset=utf-8'
            elif self.path == '/api/snapshot':
                data = json.dumps(demo.snapshot(), ensure_ascii=False, allow_nan=False).encode()
                content_type = 'application/json; charset=utf-8'
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header('Content-Type', content_type)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):
            pass
    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--intersection', default='20386')
    parser.add_argument('--locations-file', type=Path, default=ROOT / 'demos/data/intersections.json')
    parser.add_argument('--port', type=int, default=8765)
    parser.add_argument('--interval', type=float, default=10, help='Upstream polling interval in seconds (minimum 5)')
    parser.add_argument('--max-age', type=float, default=30, help='Stale threshold in seconds')
    parser.add_argument('--max-calls', type=int, default=100, help='Total upstream requests allowed per run, including location')
    parser.add_argument('--mock', action='store_true')
    parser.add_argument('--once', action='store_true', help='Print one snapshot and exit')
    args = parser.parse_args()
    if not math.isfinite(args.interval) or args.interval < 5 or not math.isfinite(args.max_age) or args.max_age <= 0 or args.max_calls < 2:
        parser.error('interval >= 5, max-age > 0, max-calls >= 2 required')
    load_dotenv(ROOT / '.env')
    signal_key = os.getenv('TDATA_SIGNAL_API_KEY') or os.getenv('API_KEY')
    map_key = os.getenv('TDATA_MAP_API_KEY')
    catalog = None
    if not args.mock and args.locations_file.exists():
        try:
            catalog = json.loads(args.locations_file.read_text(encoding='utf-8'))['locations']
            if not isinstance(catalog, dict) or any(not isinstance(v, dict) for v in catalog.values()):
                raise ValueError('Invalid locations')
        except (OSError, ValueError, KeyError):
            parser.error('위치 파일 형식이 잘못되었습니다.')
        print(f'위치 파일 사용: {args.locations_file} ({len(catalog)}곳)', flush=True)
    if not args.mock and (not signal_key or (catalog is None and not map_key)):
        parser.error('루트 .env에 API_KEY(또는 TDATA_SIGNAL_API_KEY)와 TDATA_MAP_API_KEY를 각각 설정하거나 --mock을 사용하세요.')
    demo = Demo(Client(signal_key, map_key, ROOT / "demos/.cache", catalog=catalog), args.intersection, args.interval, args.max_age, args.max_calls, args.mock)
    if args.once:
        print(json.dumps(demo.snapshot(), ensure_ascii=False, indent=2))
        return
    server = ThreadingHTTPServer(('127.0.0.1', args.port), handler_for(demo))
    print(f'http://127.0.0.1:{args.port} — 교차로 {args.intersection}; 종료 Ctrl+C', flush=True)
    print(f'실행당 API 요청 최대 {args.max_calls}회, 조회 간격 {args.interval}초. 브라우저를 닫으면 조회 중지.', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        demo.client.session.close()


if __name__ == '__main__':
    main()

"""NAVER API HUB place search. Credentials never leave this process."""
import html
import math
import re
import threading
import time
import requests

URL = 'https://naverapihub.apigw.ntruss.com/search/v1/local'


def normalize_place(item):
    lon, lat = float(item['mapx']), float(item['mapy'])
    # Accept decimal WGS84 and the integer 1e7 representation used by local search.
    if abs(lon) > 180 and abs(lat) > 90:
        lon, lat = lon / 1e7, lat / 1e7
    if not (math.isfinite(lat) and math.isfinite(lon) and -90 <= lat <= 90 and -180 <= lon <= 180):
        raise ValueError('Invalid coordinates')
    name = html.unescape(re.sub(r'<[^>]*>', '', str(item.get('title', '')))).strip()
    if not name or (lon == 0 and lat == 0):
        raise ValueError('Missing place')
    return {'name': name, 'address': str(item.get('roadAddress') or item.get('address') or ''),
            'latitude': lat, 'longitude': lon}


class PlaceService:
    def __init__(self, client_id, secret, session=None):
        self.client_id, self.secret = client_id, secret
        self.session = session or requests.Session()
        self.lock = threading.Lock()
        self.retry_until = 0

    def search(self, query):
        query = query.strip()
        if not query or len(query) > 100:
            return 400, {'error': '검색어를 1~100자로 입력하세요.'}
        if not self.client_id or not self.secret:
            return 503, {'error': '서버에 네이버 장소 검색 키가 설정되지 않았습니다.'}
        with self.lock:
            if time.monotonic() < self.retry_until:
                return 429, {'error': '검색 요청이 많습니다. 잠시 후 다시 검색하세요.',
                             'retry_after': math.ceil(self.retry_until - time.monotonic())}
            self.retry_until = time.monotonic() + 0.5
            try:
                response = self.session.get(URL, headers={
                    'X-NCP-APIGW-API-KEY-ID': self.client_id,
                    'X-NCP-APIGW-API-KEY': self.secret}, params={
                        'query': query, 'display': 5, 'start': 1, 'sort': 'random', 'format': 'json'},
                    timeout=10)
                if response.status_code == 429:
                    self.retry_until = time.monotonic() + 60
                    return 429, {'error': '장소 검색 호출 한도에 도달했습니다.', 'retry_after': 60}
                if response.status_code in (401, 403):
                    return 502, {'error': '네이버 검색 인증 또는 지역 검색 권한을 확인하세요.'}
                if response.status_code != 200:
                    return 502, {'error': '네이버 장소 검색에 실패했습니다.'}
                payload = response.json()
                if not isinstance(payload, dict) or not isinstance(payload.get('items'), list):
                    raise ValueError('Invalid response')
                places = []
                for item in payload['items'][:5]:
                    try:
                        places.append(normalize_place(item))
                    except (KeyError, TypeError, ValueError, OverflowError):
                        continue
                if payload['items'] and not places:
                    return 502, {'error': '검색 결과에 유효한 위치 좌표가 없습니다.'}
                return 200, {'places': places}
            except (requests.RequestException, ValueError):
                return 502, {'error': '장소 검색 서버 연결 실패 또는 잘못된 응답입니다.'}

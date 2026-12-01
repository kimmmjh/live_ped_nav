"""Station arrivals for the walking guide, shared briefly between phones."""
from datetime import datetime, timedelta, timezone
import re
import threading
import time
from urllib.parse import quote

import requests

SEOUL = timezone(timedelta(hours=9))
URL = 'http://swopenapi.seoul.go.kr/api/subway'
ALIASES = {'대흥': '대흥(서강대앞)', '공릉': '공릉(서울산업대입구)', '남한산성입구': '남한산성입구(성남법원, 검찰청)',
           '대모산입구': '대모산', '천호': '천호(풍납토성)', '몽촌토성': '몽촌토성(평화의문)',
           '응암': '응암순환(상선)'}
LINES = {str(1000+n): f'{n}호선' for n in range(1, 10)}
LINES.update({'1061': '중앙선', '1063': '경의중앙선', '1065': '공항철도', '1067': '경춘선',
              '1075': '수인분당선', '1077': '신분당선', '1092': '우이신설선', '1093': '서해선',
              '1081': '경강선', '1032': 'GTX-A', '1094': '신림선'})


def directions(rows, station, now):
    groups = {}
    for row in rows:
        if not isinstance(row, dict) or row.get('statnNm') not in (station, ALIASES.get(station, station)):
            continue
        line = str(row.get('subwayId') or '')
        updown = str(row.get('updnLine') or '')
        heading = str(row.get('trainLineNm') or '').partition(' - ')[2].strip() or updown
        if not line or not heading:
            continue
        try:
            stamp = datetime.fromisoformat(row['recptnDt']).replace(tzinfo=SEOUL).timestamp()
        except (ValueError, KeyError, TypeError):
            continue
        if not -5 <= now - stamp <= 180:
            continue
        identity = f'{line}/{updown}/{heading}'
        group = groups.setdefault(identity, {'id': identity, 'label': f'{LINES.get(line, line)} · {heading}',
                                             'arrivals': set()})
        code = str(row.get('arvlCd'))
        if code == '2':
            continue
        message = str(row.get('arvlMsg2') or '').strip()
        try:
            seconds = int(row['barvlDt'])
        except (ValueError, KeyError, TypeError):
            seconds = 0
        # Some rows carry their estimate only in the passenger-facing message.
        if seconds <= 0:
            match = re.match(r'^(?:(\d+)분\s*)?(?:(\d+)초\s*)?후', message)
            if match:
                seconds = int(match[1] or 0) * 60 + int(match[2] or 0)
        if code != '1' and seconds > 0 and stamp + seconds > now:
            group['arrivals'].add(stamp + seconds)
        elif message and (seconds <= 0 or code in ('0', '1')):
            stops = re.match(r'^\[(\d+)\]번째 전역', message)
            if stops and int(stops[1]) > 0:
                count = int(stops[1])
                estimated = stamp + count * 120
                if estimated > now and estimated < group.get('estimated_arrival', float('inf')):
                    group.update(estimated_arrival=estimated, message=f'{count}개 역 전' + (f' · {row["arvlMsg3"]}' if row.get('arvlMsg3') else ''))
                continue
            if now - stamp > 60:
                continue
            group.setdefault('message', message)
    return [{**group, 'arrivals': sorted(group['arrivals'])} for group in groups.values()]


class SubwayService:
    def __init__(self, key):
        self.key = key
        self.cache = {}
        self.lock = threading.Lock()

    def get(self, station):
        if not re.fullmatch(r'[가-힣A-Za-z0-9·(). -]{1,40}', station):
            return 400, {'error': '역 이름을 확인해 주세요.'}
        if not self.key:
            return 503, {'error': '서버에 지하철 API 키가 설정되지 않았습니다.'}
        with self.lock:
            now = time.time()
            self.cache = {s: entry for s, entry in self.cache.items() if entry[0] > now}
            if station in self.cache:
                return self.cache[station][1]
            name = quote(ALIASES.get(station, station), safe='')
            try:
                response = requests.get(f'{URL}/{self.key}/json/realtimeStationArrival/1/60/{name}',
                                        timeout=7, allow_redirects=False)
                response.raise_for_status()
                body = response.json()
                rows = body.get('realtimeArrivalList')
                code = body.get('code') or (body.get('errorMessage') or {}).get('code')
                if code == 'INFO-200':
                    rows = []
                if not isinstance(rows, list) or code not in (None, 'INFO-000', 'INFO-200'):
                    raise ValueError('Unexpected upstream response')
                result = 200, {'directions': directions(rows, station, time.time())}
            except (requests.RequestException, ValueError, AttributeError):
                result = 502, {'error': '지하철 도착정보를 가져오지 못했어요.'}
            self.cache[station] = time.time() + 20, result
            return result

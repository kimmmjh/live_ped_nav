"""Station arrivals for the walking guide, shared briefly between phones."""
from datetime import datetime, timedelta, timezone
import re
import threading
import time
from urllib.parse import quote

import requests

SEOUL = timezone(timedelta(hours=9))
URL = 'http://swopenapi.seoul.go.kr/api/subway'
# Seoul Open Data Plaza OA-12764, 실시간도착_역정보 (2026-11-02).
QUALIFIED_NAMES = (
    '쌍용(나사렛대)', '총신대입구(이수)', '신정(은행정)', '오목교(목동운동장앞)',
    '군자(능동)', '아차산(어린이대공원후문)', '광나루(장신대)', '천호(풍납토성)',
    '굽은다리(강동구민회관앞)', '새절(신사)', '증산(명지대앞)', '월드컵경기장(성산)',
    '대흥(서강대앞)', '안암(고대병원앞)', '월곡(동덕여대)', '상월곡(한국과학기술연구원)',
    '화랑대(서울여대입구)', '공릉(서울산업대입구)', '어린이대공원(세종대)',
    '숭실대입구(살피재)', '상도(중앙대앞)', '몽촌토성(평화의문)', '남한산성입구(성남법원,검찰청)',
)
ALIASES = {name.partition('(')[0]: name for name in QUALIFIED_NAMES}
ALIASES.update({'이수': '총신대입구(이수)', '응암': '응암순환(상선)', '4.19민주묘지': '4.19 민주묘지'})
# The API publishes different lines of the same interchange under separate names.
INTERCHANGES = {'올림픽공원': ('올림픽공원', '올림픽공원(한국체대)'), '서울': ('서울', '서울역')}


def station_names(station):
    station = re.sub(r',\s+', ',', station.strip())
    if station in ('신촌(경의중앙선)', '응암순환(상선)'):
        return (station,)
    base = station.partition('(')[0].strip()
    if base == '서울역':
        base = '서울'
    return INTERCHANGES.get(base, (ALIASES.get(base, base),))


LINES = {str(1000+n): f'{n}호선' for n in range(1, 10)}
LINES.update({'1061': '중앙선', '1063': '경의중앙선', '1065': '공항철도', '1067': '경춘선',
              '1075': '수인분당선', '1077': '신분당선', '1092': '우이신설선', '1093': '서해선',
              '1081': '경강선', '1032': 'GTX-A', '1094': '신림선'})


def directions(rows, station, now):
    names = station_names(station)
    groups = {}
    for row in rows:
        if not isinstance(row, dict) or row.get('statnNm') not in names:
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
        if not re.fullmatch(r'[가-힣A-Za-z0-9·()., -]{1,40}', station):
            return 400, {'error': '역 이름을 확인해 주세요.'}
        if not self.key:
            return 503, {'error': '서버에 지하철 API 키가 설정되지 않았습니다.'}
        with self.lock:
            now = time.time()
            self.cache = {s: entry for s, entry in self.cache.items() if entry[0] > now}
            if station in self.cache:
                return self.cache[station][1]
            try:
                rows = []
                for station_name in station_names(station):
                    name = quote(station_name, safe='')
                    response = requests.get(f'{URL}/{self.key}/json/realtimeStationArrival/1/60/{name}',
                                            timeout=7, allow_redirects=False)
                    response.raise_for_status()
                    body = response.json()
                    batch = body.get('realtimeArrivalList')
                    code = body.get('code') or (body.get('errorMessage') or {}).get('code')
                    if code == 'INFO-200':
                        batch = []
                    if not isinstance(batch, list) or code not in (None, 'INFO-000', 'INFO-200'):
                        raise ValueError('Unexpected upstream response')
                    rows.extend(batch)
                result = 200, {'directions': directions(rows, station, time.time())}
            except (requests.RequestException, ValueError, AttributeError):
                result = 502, {'error': '지하철 도착정보를 가져오지 못했어요.'}
            self.cache[station] = time.time() + 20, result
            return result

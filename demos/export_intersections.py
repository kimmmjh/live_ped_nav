"""Fetch one unfiltered T-Data intersection page and merge it into a local catalog."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from urllib.parse import quote

from dotenv import load_dotenv
import requests

from live_signal_map import ROOT, MAP_URL, DataError, location_from_row

DEFAULT_OUTPUT = ROOT / 'demos/data/intersections.json'


def unpack(payload):
    """Reject unknown/error envelopes instead of interpreting them as an empty list."""
    total = None
    if isinstance(payload, list):
        return payload, total
    if isinstance(payload, dict):
        value = payload.get('totalCount')
        if value is not None:
            try:
                total = int(value)
                if total < 0: raise ValueError
            except (ValueError, TypeError):
                raise DataError('잘못된 totalCount 응답') from None
        for key in ('data', 'items', 'item', 'result'):
            if isinstance(payload.get(key), list):
                return payload[key], total
        if 'itstId' in payload:
            return [payload], total
    raise DataError('목록 응답 형식을 확인할 수 없습니다. 기존 파일은 변경하지 않았습니다.')


def merge_catalog(path, payload, page, page_size):
    rows, total = unpack(payload)
    existing = {'locations': {}, 'fetches': []}
    if path.exists():
        existing = json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(existing.get('locations'), dict) or not isinstance(existing.get('fetches'), list):
            raise DataError('기존 파일 형식이 다릅니다. 다른 --output 경로를 사용하세요.')
    locations = dict(existing['locations'])
    invalid = 0
    for row in rows:
        try:
            if not isinstance(row, dict) or row.get('itstId') is None or not str(row['itstId']).strip():
                raise DataError('교차로 ID 없음')
            loc = location_from_row(row)
            locations[loc['id']] = {'name': loc['name'], 'latitude': loc['latitude'], 'longitude': loc['longitude']}
        except (DataError, KeyError, TypeError, ValueError):
            invalid += 1
    stamp = datetime.now(timezone.utc).isoformat()
    # A short page is not proof of completion: the server may cap numOfRows.
    result = {
        'schema_version': 1, 'source': MAP_URL, 'coordinate_system': 'WGS84',
        'location_kind': 'intersection_center', 'updated_at': stamp,
        'count': len(locations), 'coverage': 'unverified',
        'fetches': existing['fetches'] + [{'fetched_at': stamp, 'page': page,
            'requested_page_size': page_size, 'returned_rows': len(rows),
            'invalid_rows': invalid, 'reported_total': total}],
        'locations': locations,
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + '.tmp')
    temporary.write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)+'\n', encoding='utf-8')
    temporary.replace(path)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=DEFAULT_OUTPUT)
    parser.add_argument('--page', type=int, default=1)
    parser.add_argument('--page-size', type=int, default=10000,
                        help='Requested size; the server may apply a smaller limit')
    args = parser.parse_args()
    if args.page < 1 or args.page_size < 1:
        parser.error('page와 page-size는 양수여야 합니다.')
    load_dotenv(ROOT / '.env')
    key = os.getenv('TDATA_MAP_API_KEY') or os.getenv('API_KEY')
    if not key:
        parser.error('.env에 TDATA_MAP_API_KEY 또는 API_KEY를 설정하세요.')
    # Exactly one request: no itstId, retries or automatic next-page requests.
    try:
        response = requests.get(f'{MAP_URL}?apikey={quote(key, safe="")}',
            params={'type': 'json', 'pageNo': args.page, 'numOfRows': args.page_size}, timeout=30)
        if response.status_code == 429:
            try:
                details = response.json()
                available = details.get('nextCallAvailableAt') if isinstance(details, dict) else None
            except ValueError:
                available = None
            # Only a validated date can be printed; never print response URLs or key echoes.
            try:
                available = datetime.strptime(str(available), '%Y-%m-%d %H:%M:%S').isoformat(sep=' ')
            except ValueError:
                available = '응답에 없음'
            raise DataError(f'HTTP 429: 위치 API 호출 제한. 다음 가능 시각(KST): {available}. 파일은 유지합니다.')
        if response.status_code != 200:
            raise DataError(f'T-Data HTTP {response.status_code}. 파일은 유지합니다.')
        result = merge_catalog(args.output, response.json(), args.page, args.page_size)
    except requests.RequestException:
        parser.exit(1, 'T-Data 연결 실패 또는 시간 초과. 자동 재시도하지 않습니다.\n')
    except (DataError, ValueError, OSError) as error:
        # Parsing/IO errors have no request URL; requests exceptions handled above.
        parser.exit(1, f'{error}\n')
    latest = result['fetches'][-1]
    print(f"저장: {args.output}\n누적 {result['count']}곳 / 이번 응답 {latest['returned_rows']}행 / 제외 {latest['invalid_rows']}행")
    print('전체 목록 수집 여부는 미확인입니다. 반환 개수·전체 건수·페이지 지원을 확인하세요.')
    if latest['reported_total'] is not None:
        print(f"서버가 보고한 전체 건수: {latest['reported_total']}")


if __name__ == '__main__':
    main()

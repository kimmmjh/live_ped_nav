"""Audit nearby same-name Tdata IDs; --live makes one signal request per candidate.

Writes public evidence only. Coordinates and ID sets constrain each reviewed mapping.
"""
import argparse
from collections import defaultdict
from datetime import datetime, timezone
import json
import math
import os
from pathlib import Path
import time

ROOT = Path(__file__).resolve().parents[1]


def duplicate_groups(locations):
    names = defaultdict(list)
    for row in locations:
        names[row['name'].strip()].append(row)
    groups = []
    for name, rows in names.items():
        # Require every member to be close: do not merge chains of separate junctions.
        if len(rows) < 2:
            continue
        for i, row in enumerate(rows):
            nearby = [other for other in rows if math.hypot(
                (other['longitude']-row['longitude'])*88300,
                (other['latitude']-row['latitude'])*111320) <= 10]
            if len(nearby) > 1 and all(math.hypot((a['longitude']-b['longitude'])*88300,
                    (a['latitude']-b['latitude'])*111320) <= 10 for a in nearby for b in nearby):
                ids = sorted(item['id'] for item in nearby)
                if not any(group['ids'] == ids for group in groups):
                    groups.append({'name': name, 'ids': ids, 'locations': nearby})
    return groups


def choose_preferred(group):
    available = [key for key, value in group['evidence'].items() if value['result'] in ('available', 'stale')]
    rejected = {'no_response', 'no_pedestrian_signal'}
    if len(available) == 1 and all(value['result'] in rejected for key, value in group['evidence'].items() if key != available[0]):
        return available[0]
    return None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--live', action='store_true')
    args = parser.parse_args()
    groups = duplicate_groups(json.loads((ROOT/'mobile/assets/intersections.json').read_text())['locations'])
    if not args.live:
        print(json.dumps(groups, ensure_ascii=False, indent=2))
        return
    from dotenv import load_dotenv
    from demos.live_signal_map import Client, DataError, SIGNAL_URL, signal_snapshot
    load_dotenv(ROOT/'.env')
    client = Client(os.getenv('TDATA_SIGNAL_API_KEY') or os.getenv('API_KEY'), None)
    try:
        for group in groups:
            group['evidence'] = {}
            for identity in group['ids']:
                try:
                    row = client.fetch(SIGNAL_URL, identity)
                    snap = signal_snapshot(row, time.time(), 30)
                    signals = [s for s in snap['signals'] if s['raw_state'] in ('stop-And-Remain', 'protected-Movement-Allowed')]
                    result = 'available' if snap['fresh'] and signals else 'stale' if signals else 'no_pedestrian_signal'
                    evidence = {'result': result, 'directions': [s['direction'] for s in signals]}
                except DataError as error:
                    if error.retry_after:
                        raise SystemExit('Rate limited: stopped without writing partial mappings') from None
                    evidence = {'result': 'no_response' if '의 응답이 없습니다' in str(error) else 'request_error'}
                group['evidence'][identity] = evidence
                print(group['name'], identity, evidence, flush=True)
                time.sleep(1.2)
            group['preferredId'] = choose_preferred(group)
    finally:
        client.session.close()
    result = {'checkedAt': datetime.now(timezone.utc).isoformat(), 'groups': groups}
    target = ROOT/'mobile/assets/intersection_signal_matches.json'
    target.write_text(json.dumps(result, ensure_ascii=False, indent=2)+'\n')
    print(f'Saved {len(groups)} groups; {sum(g["preferredId"] is not None for g in groups)} resolved')


if __name__ == '__main__':
    main()

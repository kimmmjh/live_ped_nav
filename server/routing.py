"""Walking routes with distance, turn, crossing and terrain objectives."""
from collections import defaultdict
from contextlib import closing
import filecmp
import heapq
import json
import math
from pathlib import Path
import sqlite3
import threading
import time
from functools import lru_cache
from itertools import count as sequence
from .route_costs import RouteObjective, ObjectiveUnavailable, STRATEGIES, LABELS, BASE_WALK_SPEED
from .walkability import public_links

DEFAULT_DB = Path(__file__).resolve().parents[1] / 'mobile/assets/walk_network_seoul_v2.db'
# Local metric approximation for Seoul, used only for projecting onto a polyline.
X_SCALE, Y_SCALE = 111320 * math.cos(math.radians(37.57)), 111320
MAX_SNAP_METERS = 200
ROAD_COLUMNS = {'id', 'bgng_lnkg_id', 'end_lnkg_id', 'lnkg_len', 'crswk', 'west', 'east', 'south', 'north', 'coordinates'}
CANDIDATE_COLUMNS = {'facility_id', 'road_id', 'rank', 'distance_m', 'fraction',
                     'projected_longitude', 'projected_latitude', 'status'}


def check_road_database(path):
    """Reject a static network older than the queries below before serving requests."""
    with closing(sqlite3.connect(Path(path).resolve(strict=True).as_uri() + '?mode=ro', uri=True)) as db:
        def columns(table):
            return {row[1] for row in db.execute(f'PRAGMA table_info({table})')}
        missing = ROAD_COLUMNS - columns('roads')
        candidates = columns('crosswalk_road_candidates')
        if candidates:
            missing |= CANDIDATE_COLUMNS - candidates
    if missing:
        raise ValueError('walking network database lacks ' + ', '.join(sorted(missing)))


def distance(a, b):
    return math.hypot((a[0] - b[0]) * X_SCALE, (a[1] - b[1]) * Y_SCALE)


def cumulative(coords):
    values = [0.0]
    for a, b in zip(coords, coords[1:]):
        values.append(values[-1] + distance(a, b))
    return values


def point_at(coords, lengths, position):
    for i in range(1, len(coords)):
        if position <= lengths[i]:
            span = lengths[i] - lengths[i - 1]
            t = (position - lengths[i - 1]) / span if span else 0
            return [coords[i - 1][j] + t * (coords[i][j] - coords[i - 1][j]) for j in (0, 1)]
    return list(coords[-1])


def slice_line(coords, start, end):
    if start > end:
        return list(reversed(slice_line(coords, end, start)))
    lengths = cumulative(coords)
    lo, hi = start * lengths[-1], end * lengths[-1]
    return [point_at(coords, lengths, lo)] + [list(p) for p, d in zip(coords, lengths) if lo < d < hi] + [point_at(coords, lengths, hi)]


def project(point, coords):
    lengths = cumulative(coords)
    best = (math.inf, 0.0, coords[0])
    for i, (a, b) in enumerate(zip(coords, coords[1:])):
        dx, dy = (b[0] - a[0]) * X_SCALE, (b[1] - a[1]) * Y_SCALE
        px, py = (point[0] - a[0]) * X_SCALE, (point[1] - a[1]) * Y_SCALE
        square = dx * dx + dy * dy
        t = max(0, min(1, (px * dx + py * dy) / square)) if square else 0
        xy = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]
        fraction = (lengths[i] + t * (lengths[i + 1] - lengths[i])) / lengths[-1] if lengths[-1] else 0
        candidate = (distance(point, xy), fraction, xy)
        if candidate[0] < best[0]:
            best = candidate
    return best


class RouteError(Exception):
    pass


class WalkingGraph:
    def __init__(self, path):
        self.path = Path(path)
        self.edges = {}
        self.adjacency = defaultdict(list)
        self.signal_facility_counts = {}
        self.crossing_positions = defaultdict(list)
        self.surveyed_facilities = set()
        self.fallback_links = {}
        self.surveyed_links = defaultdict(list)
        self.surveyed_turns = defaultdict(list)
        self.alternative_notes = []
        # No dependency on the original NODE file: shared endpoint IDs define connectivity.
        with closing(self.connect()) as db:
            self.has_facilities = db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='crosswalk_road_candidates'").fetchone() is not None
            for identity, u, v, length, crosswalk, raw in db.execute(
                    'SELECT id,bgng_lnkg_id,end_lnkg_id,lnkg_len,crswk,coordinates FROM roads'):
                if not math.isfinite(length) or length < 0:
                    raise ValueError('Invalid edge length')
                if length == 0:
                    length = cumulative(json.loads(raw))[-1]
                self.edges[identity] = (u, v, length, crosswalk, raw)
                self.adjacency[u].append((v, length, identity, 0.0, 1.0))
                self.adjacency[v].append((u, length, identity, 1.0, 0.0))
            if self.has_facilities:
                self.signal_facility_counts = dict(db.execute(
                    'SELECT tgis_intersection_id, COUNT(*) FROM crosswalk_facilities WHERE has_signal=1 GROUP BY tgis_intersection_id'))
                if self.path.resolve() == DEFAULT_DB.resolve() or filecmp.cmp(self.path, DEFAULT_DB, shallow=False):
                    self.load_surveyed_links(db)
                for road_id, fraction, facility_id in db.execute(
                        "SELECT road_id,fraction,facility_id FROM crosswalk_road_candidates WHERE distance_m<=5 OR status='crossing_edge'"):
                    if self.allows_original_link(facility_id, road_id):
                        self.crossing_positions[road_id].append((fraction, facility_id))

    def allows_original_link(self, facility, road):
        if facility in self.surveyed_facilities:
            return False
        allowed = self.fallback_links.get(facility)
        return allowed is None or road in allowed

    def load_surveyed_links(self, db):
        db.row_factory = sqlite3.Row
        facilities = {r['id']: dict(r) for r in db.execute(
            'SELECT id,intersection_name,has_signal,longitude,latitude,tgis_intersection_id FROM crosswalk_facilities WHERE has_signal=1')}
        db.row_factory = None
        reference = json.loads((DEFAULT_DB.parent / 'crosswalk_axes.json').read_text())
        self.fallback_links = reference['fallback']
        for survey in reference['axes']:
            fid = survey['id']
            self.surveyed_facilities.add(fid)
            for road, fraction, start, end, gap in survey['roads']:
                self.surveyed_links[road].append((start, end, {**facilities[fid], 'road_id':road, 'fraction':fraction,
                    'rank':1, 'status':'surveyed', 'distance_m':gap}))

            for r1,s1,f1,r2,s2,f2 in survey['pairs']:
                for first,joint1,from_fraction,second,joint2,to_fraction in (
                        (r1,s1,f1,r2,s2,f2),(r2,s2,f2,r1,s1,f1)):
                    candidate = {**facilities[fid], 'road_id':second, 'fraction':joint2,
                                 'rank':1, 'status':'surveyed', 'distance_m':distance(
                                     survey['center'],json.loads(self.edges[second][4])[0 if joint2==0 else -1])}
                    self.surveyed_turns[first,second].append((joint1,from_fraction,joint2,to_fraction,candidate))

    def joined_crossings(self, incoming, identity, a, b):
        if not incoming:
            return
        previous, start, end = incoming
        for joint1, f1, joint2, f2, candidate in self.surveyed_turns.get((previous,identity), ()):
            if (end==joint1 and a==joint2 and min(start,end)-1e-7<=f1<=max(start,end)+1e-7
                    and min(a,b)-1e-7<=f2<=max(a,b)+1e-7):
                yield candidate

    @lru_cache(maxsize=50000)
    def segment(self, identity, a, b):
        return slice_line(json.loads(self.edges[identity][4]), a, b)

    def connect(self):
        return sqlite3.connect(self.path.resolve().as_uri() + '?mode=ro', uri=True)

    def snap(self, point):
        lon, lat = point
        dx, dy = MAX_SNAP_METERS / X_SCALE, MAX_SNAP_METERS / Y_SCALE
        west, east, south, north = lon - dx, lon + dx, lat - dy, lat + dy
        cells = [f'{x}:{y}' for x in range(math.floor(west / .002), math.floor(east / .002) + 1)
                 for y in range(math.floor(south / .002), math.floor(north / .002) + 1)]
        with closing(self.connect()) as db:
            candidates = db.execute(f'''SELECT id FROM roads WHERE id IN (
                SELECT road_id FROM road_cells WHERE cell_id IN ({','.join('?' for _ in cells)}))
                AND east >= ? AND west <= ? AND north >= ? AND south <= ? ORDER BY id''',
                [*cells, west, east, south, north]).fetchall()
        best = None
        for (identity,) in candidates:
            gap, fraction, xy = project(point, json.loads(self.edges[identity][4]))
            if best is None or gap < best['distance_m']:
                best = dict(link_id=identity, fraction=fraction, coordinates=xy, distance_m=gap)
        if best is None or best['distance_m'] > MAX_SNAP_METERS:
            raise RouteError('선택한 장소 근처에 보행로가 없습니다. 다른 위치를 선택해 주세요.')
        return best

    def route(self, origin, destination, penalties=None, objective=None, upper_bound=math.inf, blocked=frozenset()):
        penalties = penalties or {}
        start, end = self.snap(origin), self.snap(destination)
        extra = defaultdict(list)
        for snap, virtual in ((start, -1), (end, -2)):
            u, v, length, _, _ = self.edges[snap['link_id']]
            f = snap['fraction']
            for node, fraction in ((u, 0.0), (v, 1.0)):
                cost = abs(f - fraction) * length
                extra[virtual].append((node, cost, snap['link_id'], f, fraction))
                extra[node].append((virtual, cost, snap['link_id'], fraction, f))
        if start['link_id'] == end['link_id']:
            cost = abs(start['fraction'] - end['fraction']) * self.edges[start['link_id']][2]
            extra[-1].append((-2, cost, start['link_id'], start['fraction'], end['fraction']))
        # Incoming directed segment is part of the state for turn/crossing costs.
        objective = objective or RouteObjective(self, 'distance')
        expanded = objective.strategy in ('turns', 'crossings', 'recommended')
        initial = (-1, None)
        costs, previous, serial = {initial: 0.0}, {}, sequence()
        queue = [(0.0, next(serial), initial)]
        final = None
        while queue:
            cost, _, state = heapq.heappop(queue)
            node, incoming = state
            if cost != costs[state]: continue
            if time.monotonic() > objective.deadline:
                raise ObjectiveUnavailable('탐색 시간 제한으로 일부 경로를 계산하지 못했습니다.')
            if node == -2:
                final = state
                break
            for neighbor, weight, identity, a, b in (*self.adjacency.get(node, ()), *extra.get(node, ())):
                if neighbor == -1: continue
                if identity in blocked and abs(a - b) > 1e-12: continue
                base = cost + objective.distance_cost(weight) * penalties.get(identity, 1.0)
                if base > upper_bound + 1e-7: continue
                total = base + objective.extra_cost(incoming, identity, a, b)
                if total > upper_bound + 1e-7: continue
                next_incoming = ((identity, a, b) if abs(a-b)>1e-12 else incoming) if expanded else None
                next_state = (neighbor, next_incoming)
                if total < costs.get(next_state, math.inf):
                    costs[next_state] = total
                    previous[next_state] = (state, identity, a, b)
                    heapq.heappush(queue, (total, next(serial), next_state))
        if final is None:
            raise RouteError('두 장소를 연결하는 보행 경로를 찾지 못했습니다. 다른 위치를 선택해 주세요.')
        steps, state = [], final
        while state != initial:
            parent, identity, a, b = previous[state]
            steps.append((identity, a, b))
            state = parent
        return self.materialize(list(reversed(steps)), start, end)

    def materialize(self, steps, start, end):
        coords, links, crosswalks = [], [], []
        actual_distance = 0.0
        for identity, a, b in steps:
            if abs(a - b) < 1e-12:
                continue
            edge = self.edges[identity]
            actual_distance += abs(a - b) * edge[2]
            segment = slice_line(json.loads(edge[4]), a, b)
            # Reject inconsistent endpoint geometry rather than drawing a shortcut.
            if coords and distance(coords[-1], segment[0]) > 3:
                raise RouteError('보행로 연결 좌표가 일치하지 않아 경로를 표시할 수 없습니다.')
            coords.extend(segment if not coords else segment[1:])
            if edge[3]:
                crosswalks.append(segment)
            links.append({'id': identity, 'crswk': edge[3], 'from_fraction': a, 'to_fraction': b})
        if len(coords) < 2:
            coords = [start['coordinates'], end['coordinates']]
        return {'distance_m': round(actual_distance, 1), 'coordinates': coords, 'links': links, 'crosswalks': crosswalks,
                'crosswalk_candidates': self.facility_candidates(links),
                'snapped_origin': start, 'snapped_destination': end}


    def facility_candidates(self, links):
        """Point proximity is a review candidate, never a confirmed crossing or signal."""
        if not self.has_facilities or not links:
            return []
        matches = defaultdict(list)
        identities = list({link['id'] for link in links})
        with closing(self.connect()) as db:
            db.row_factory = sqlite3.Row
            for offset in range(0, len(identities), 500):
                chunk = identities[offset:offset + 500]
                for row in db.execute(f"""SELECT f.id, f.intersection_name, f.has_signal,
                    f.longitude, f.latitude, f.tgis_intersection_id, c.road_id, c.distance_m, c.fraction, c.rank, c.status, c.projected_longitude, c.projected_latitude
                    FROM crosswalk_road_candidates c JOIN crosswalk_facilities f ON f.id=c.facility_id
                    JOIN roads route_road ON route_road.id=c.road_id
                    WHERE c.road_id IN ({','.join('?' for _ in chunk)})
                      AND (c.distance_m<=5 OR c.status='crossing_edge')
                      AND (route_road.crswk=1 OR NOT EXISTS (
                        SELECT 1 FROM crosswalk_road_candidates other
                        JOIN roads other_road ON other_road.id=other.road_id
                        WHERE other.facility_id=c.facility_id AND (
                          other_road.crswk=1 OR
                          (c.fraction IN (0,1) AND other.fraction BETWEEN 0.05 AND 0.95
                           AND other.distance_m<=c.distance_m)
                        )
                      ))""", chunk):
                    if self.allows_original_link(row['id'],row['road_id']):
                        matches[row['road_id']].append(dict(row))
        candidates, along = {}, 0.0
        previous = None
        for link in links:
            a, b = link['from_fraction'], link['to_fraction']
            full_length = cumulative(json.loads(self.edges[link['id']][4]))[-1]
            surveyed = [candidate for start,end,candidate in self.surveyed_links.get(link['id'], ())
                        if min(a,b)<=start+1e-7 and max(a,b)>=end-1e-7]
            for candidate in [*matches[link['id']], *surveyed, *self.joined_crossings(previous,link['id'],a,b)]:
                fraction = candidate['fraction']
                if not min(a, b) <= fraction <= max(a, b):
                    continue
                if candidate['status'] == 'crossing_edge':
                    candidate = {**candidate, 'edge_point': [candidate['projected_longitude'], candidate['projected_latitude']],
                                 'crossing_start_m': along, 'crossing_length_m': abs(b - a) * full_length}
                candidate = {**candidate, 'along_m': along + abs(fraction - a) * full_length,
                             'status': 'unverified',
                             'signal_facility_count': self.signal_facility_counts.get(candidate['tgis_intersection_id'], 0)}
                old = candidates.get(candidate['id'])
                if old is None or (candidate['distance_m'], candidate['rank']) < (old['distance_m'], old['rank']):
                    candidates[candidate['id']] = candidate
            previous = (link['id'],a,b)
            along += abs(b - a) * full_length
        return sorted(candidates.values(), key=lambda item: item['along_m'])

    def alternatives(self, origin, destination, count=4, terrain=None, preferences=None, blocked=frozenset()):
        self.alternative_notes = []
        first = self.route(origin, destination, blocked=blocked)
        first['strategies'] = ['distance']
        first['strategy_labels'] = [LABELS['distance']]
        routes = [first]
        if first['distance_m'] == 0:
            return [{**first, 'strategies': [strategy], 'strategy_labels': [LABELS[strategy]],
                     'recommended': strategy == 'recommended',
                     **({'recommendation_cost_seconds': 0} if strategy == 'recommended' else {})}
                    for strategy in ('recommended', 'distance') + STRATEGIES[1:min(count,4)]]
        search_deadline = time.monotonic() + 18
        for strategy in ('recommended',) + STRATEGIES[1:min(count,4)]:
            objective = RouteObjective(self, strategy, terrain, min(search_deadline, time.monotonic()+(8 if strategy in ('gentle','recommended') else 4)), preferences=preferences)
            try:
                bound = objective.score(first)
                candidate = self.route(origin, destination, objective=objective, upper_bound=bound, blocked=blocked)
                recommendation_score = objective.score(candidate)/BASE_WALK_SPEED if strategy == 'recommended' else None
            except (ObjectiveUnavailable, RouteError) as error:
                self.alternative_notes.append(f'{LABELS[strategy]}: {error}')
                continue
            candidate['strategies'] = [strategy]
            candidate['strategy_labels'] = [LABELS[strategy]]
            if strategy == 'recommended':
                candidate['recommended'] = True
                candidate['recommendation_cost_seconds'] = recommendation_score
                routes.insert(0,candidate)
            else:
                routes.append(candidate)
        return routes


def parse_test_blocked_links(value):
    if value == '':
        return set()
    if not isinstance(value, str):
        raise ValueError('Invalid test link IDs')
    ids = value.split(',')
    if len(ids) > 100 or any(not (item.isascii() and item.isdecimal() and 0 < len(item) <= 15) for item in ids):
        raise ValueError('Invalid test link IDs')
    return set(map(int, ids))


class RouteService:
    def __init__(self, path=DEFAULT_DB, walkability=None):
        from .elevation import TerrainTiles
        self.terrain = TerrainTiles()
        self.path, self.graph = path, None
        self.walkability = walkability
        self.lock = threading.Lock()

    def crossing_options(self, payload):
        if not self.lock.acquire(blocking=False):
            return 503, {'error': '다른 경로를 계산 중입니다.'}
        try:
            if self.graph is None: self.graph = WalkingGraph(self.path)
            from .crossing_options import crossing_options
            states = self.walkability.snapshot() if self.walkability is not None else {}
            blocked = {road_id for road_id, state in states.items() if state['status'] == 'blocked'}
            if not isinstance(payload, dict):
                raise ValueError('Invalid crossing request')
            blocked.update(parse_test_blocked_links(payload.get('test_blocked', '')))
            choices=crossing_options(self.graph,payload,blocked=blocked)
            from .elevation import attach_profiles
            attach_profiles([choice['alternative'] for choice in choices],self.terrain)
            return 200, {'choices': choices}
        except (ValueError, KeyError, TypeError, RouteError):
            return 400, {'error': '횡단 순서를 비교할 경로가 올바르지 않습니다.'}
        except (OSError, sqlite3.Error):
            return 503, {'error': '보행로 데이터를 읽을 수 없습니다.'}
        finally:
            self.lock.release()

    def get(self, params):
        preference_keys = ('slope', 'crossings', 'turns')
        has_preferences = any('prefer_' + key in params for key in preference_keys)
        try:
            extra_blocked = parse_test_blocked_links(params.get('test_blocked', [''])[0])
            preferences = {key: params.get('prefer_' + key, ['normal'])[0] for key in preference_keys}
            if any(value not in ('low', 'normal', 'high') for value in preferences.values()):
                raise ValueError('Invalid route preferences')
            values = [float(params[key][0]) for key in ('origin_lon', 'origin_lat', 'destination_lon', 'destination_lat')]
            if not all(math.isfinite(v) and abs(v) <= (180 if i % 2 == 0 else 90) for i, v in enumerate(values)):
                raise ValueError('Invalid coordinate')
        except (ValueError, KeyError, TypeError, IndexError):
            return 400, {'error': '출발·도착 좌표가 올바르지 않습니다.'}
        if not self.lock.acquire(blocking=False):
            return 503, {'error': '다른 경로를 계산 중입니다. 잠시 후 다시 시도해 주세요.'}
        try:
            if self.graph is None:
                self.graph = WalkingGraph(self.path)
            states = self.walkability.snapshot() if self.walkability is not None else {}
            blocked = {road_id for road_id, state in states.items() if state['status'] == 'blocked'}
            blocked.update(extra_blocked)
            routes = self.graph.alternatives(values[:2], values[2:], terrain=self.terrain, preferences=preferences, blocked=blocked)
            if not has_preferences:
                # Older clients label the first returned route as the shortest distance.
                routes = sorted(routes, key=lambda candidate: 'distance' not in candidate.get('strategies', ()))
            from .elevation import attach_profiles
            attach_profiles(routes, self.terrain)
            if self.walkability is not None:
                for route in routes:
                    ids = dict.fromkeys(link['id'] for link in route['links'])
                    route['walkability'] = public_links(states[road_id] for road_id in ids if road_id in states)
            return 200, {**routes[0], 'routes': routes, 'route_notes': self.graph.alternative_notes}
        except RouteError as error:
            return 404, {'error': str(error)}
        except (OSError, sqlite3.Error, ValueError):
            return 503, {'error': '보행 경로 데이터를 불러오지 못했습니다.'}
        finally:
            self.lock.release()

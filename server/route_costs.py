"""Nonnegative, distance-equivalent route objectives (all values are tunable)."""
import math
import time

STRATEGIES = ('distance', 'turns', 'crossings', 'gentle', 'recommended')
LABELS = {'recommended': '추천', 'distance': '최단 거리', 'turns': '최소 회전', 'crossings': '최소 횡단보도', 'gentle': '최소 경사'}
BASE_WALK_SPEED = 1.3  # m/s; convert recommendation seconds to distance-equivalent costs.
RECOMMENDED_DISTANCE_DIVISOR = 1.0
TURN_COST = 30.0
CROSSING_COST = 80.0
TURN_ANGLE = 45.0


class ObjectiveUnavailable(Exception):
    pass


def angle(a, b):
    if not a or not b:
        return 0.0
    return math.degrees(math.atan2(abs(a[0]*b[1]-a[1]*b[0]), a[0]*b[0]+a[1]*b[1]))


def vectors(coords):
    from .routing import X_SCALE, Y_SCALE
    return [(dx, dy) for a, b in zip(coords, coords[1:])
            if math.hypot(dx := (b[0]-a[0])*X_SCALE, dy := (b[1]-a[1])*Y_SCALE) >= 0.5]


class RouteObjective:
    def __init__(self, graph, strategy, terrain=None, deadline=math.inf, preferences=None):
        if strategy not in STRATEGIES:
            raise ValueError('Unknown route strategy')
        self.graph, self.strategy, self.terrain, self.deadline = graph, strategy, terrain, deadline
        levels = preferences or {}
        standard = {"low": 0.7, "normal": 1.0, "high": 1.3}
        uphill = {"low": 0.5, "normal": 0.7, "high": 1.5}
        self.weights = {key: scale[levels.get(key, "normal")]
                        for key, scale in (("slope", uphill), ("crossings", standard), ("turns", standard))}
        self.cache, self.heights = {}, {}

    def features(self, identity, a, b):
        key = (identity, a, b)
        if key not in self.cache:
            from .routing import cumulative, point_at
            coords = self.graph.segment(identity, a, b)
            lengths = cumulative(coords)
            # Look 5m along the geometry at each junction to avoid tiny vertex jitter.
            tangents = vectors([coords[0], point_at(coords, lengths, min(5, lengths[-1]))])
            tail = vectors([point_at(coords, lengths, max(0, lengths[-1]-5)), coords[-1]])
            dirs = vectors(coords)
            turns = sum(angle(x, y) >= TURN_ANGLE for x, y in zip(dirs, dirs[1:]))
            facilities = {fid for fraction, fid in self.graph.crossing_positions.get(identity, ())
                          if min(a,b)-1e-10 <= fraction <= max(a,b)+1e-10}
            facilities.update(candidate['id'] for start,end,candidate in self.graph.surveyed_links.get(identity, ())
                              if min(a,b)<=start+1e-7 and max(a,b)>=end-1e-7)
            # Tagged split links are one continuous crossing; facility IDs take priority.
            if not facilities and self.graph.edges[identity][3]:
                facilities = {'legacy-crossing'}
            self.cache[key] = (tangents[0] if tangents else None, tail[-1] if tail else None, turns, facilities)
        return self.cache[key]

    def elevation(self, point):
        key = tuple(point)
        if key not in self.heights:
            if self.terrain is None:
                raise ObjectiveUnavailable('고도 데이터 공급자가 없습니다.')
            try:
                value = self.terrain.elevation(*point, self.deadline)
                if not math.isfinite(value): raise ValueError('Invalid height')
                self.heights[key] = value
            except (OSError, ValueError, ImportError) as error:
                raise ObjectiveUnavailable('고도 데이터 조회 실패로 경사 비용을 계산하지 못했습니다.') from error
        return self.heights[key]

    def slope_cost(self, identity, a, b):
        from .routing import cumulative, point_at
        key = ('slope', identity, a, b)
        if key not in self.cache:
            coords = self.graph.segment(identity, a, b)
            lengths = cumulative(coords)
            total = lengths[-1]
            if total < 0.5: return 0.0
            count = max(1, math.ceil(total / 40))
            heights = [self.elevation(point_at(coords, lengths, total*i/count)) for i in range(count+1)]
            step = total/count
            climbs = [max(0.0, y-x) for x, y in zip(heights, heights[1:])]
            if self.strategy == 'recommended':
                # Multiply seconds by the base walking speed to match the search's distance base cost.
                self.cache[key] = sum(BASE_WALK_SPEED * (5*climb + (0.5*step if climb/step > 0.08 else 0))
                                      for climb in climbs)
            else:
                self.cache[key] = sum(10*climb + 20*max(0, climb-step*0.08)
                                      for climb in climbs)
        return self.cache[key]

    def extra_cost(self, incoming, identity, a, b):
        if time.monotonic() > self.deadline:
            raise ObjectiveUnavailable('탐색 시간 제한으로 일부 기준의 경로를 계산하지 못했습니다.')
        if abs(a-b) < 1e-12 or self.strategy == 'distance': return 0.0
        if self.strategy == 'gentle': return self.slope_cost(identity, a, b)
        head, _, internal, facilities = self.features(identity, a, b)
        prior = self.features(*incoming) if incoming else (None, None, 0, set())
        if self.strategy == 'turns':
            return TURN_COST * (internal + (angle(prior[1], head) >= TURN_ANGLE))
        new_facilities = facilities-prior[3]
        new_facilities.update(row['id'] for row in self.graph.joined_crossings(incoming,identity,a,b))
        if self.strategy == 'recommended':
            return (self.weights["slope"] * self.slope_cost(identity,a,b)
                    + self.weights["crossings"] * BASE_WALK_SPEED * 5*len(new_facilities)
                    + self.weights["turns"] * BASE_WALK_SPEED * 2*(internal + (angle(prior[1], head) >= TURN_ANGLE)))
        return CROSSING_COST * len(new_facilities)

    def distance_cost(self, meters):
        return meters / RECOMMENDED_DISTANCE_DIVISOR if self.strategy == 'recommended' else meters

    def score(self, route):
        score, previous = 0.0, None
        for link in route['links']:
            identity, a, b = link['id'], link['from_fraction'], link['to_fraction']
            score += self.distance_cost(abs(a-b)*self.graph.edges[identity][2]) + self.extra_cost(previous, identity, a, b)
            if abs(a-b) > 1e-12: previous = (identity, a, b)
        return score

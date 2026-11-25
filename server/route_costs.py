"""Nonnegative, distance-equivalent route objectives (all values are tunable)."""
import math
import time

STRATEGIES = ('distance', 'turns', 'crossings', 'gentle')
LABELS = {'distance': '최단 거리', 'turns': '최소 회전', 'crossings': '횡단보도 적게', 'gentle': '완만한 경로'}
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
    def __init__(self, graph, strategy, terrain=None, deadline=math.inf):
        if strategy not in STRATEGIES:
            raise ValueError('Unknown route strategy')
        self.graph, self.strategy, self.terrain, self.deadline = graph, strategy, terrain, deadline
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
                raise ObjectiveUnavailable('고도 데이터 조회 실패로 완만한 경로를 계산하지 못했습니다.') from error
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
            # 10m equivalent cost per vertical meter climbed, plus 20 per meter
            # of height change beyond 8% (both uphill and downhill).
            self.cache[key] = sum(10*max(0, y-x) + 20*max(0, abs(y-x)-step*0.08)
                                  for x,y in zip(heights, heights[1:]))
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
        return CROSSING_COST * len(facilities-prior[3])

    def score(self, route):
        score, previous = 0.0, None
        for link in route['links']:
            identity, a, b = link['id'], link['from_fraction'], link['to_fraction']
            score += abs(a-b)*self.graph.edges[identity][2] + self.extra_cost(previous, identity, a, b)
            if abs(a-b) > 1e-12: previous = (identity, a, b)
        return score

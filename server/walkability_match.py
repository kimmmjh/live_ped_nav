"""Match field observations to one sufficiently distinct sidewalk geometry."""

from collections import defaultdict
import json
import math


METERS_PER_DEGREE = 111_320
RADIUS_M = 30
CELL_SIZE = .002
MAX_TRACK_GAP_MS = 30_000


def local(origin, point):
    scale = METERS_PER_DEGREE * math.cos(math.radians(origin[1]))
    return ((point[0] - origin[0]) * scale, (point[1] - origin[1]) * METERS_PER_DEGREE)


def point(fix):
    return fix['longitude'], fix['latitude']


def cells_in(west, south, east, north):
    return [f'{x}:{y}' for x in range(math.floor(west / CELL_SIZE), math.floor(east / CELL_SIZE) + 1)
            for y in range(math.floor(south / CELL_SIZE), math.floor(north / CELL_SIZE) + 1)]


def metric_bounds(origin, meters):
    lon, lat = origin
    dlon = meters / (METERS_PER_DEGREE * math.cos(math.radians(lat)))
    dlat = meters / METERS_PER_DEGREE
    return lon - dlon, lat - dlat, lon + dlon, lat + dlat


def nearest_to_origin(start, end):
    dx, dy = end[0] - start[0], end[1] - start[1]
    square = dx * dx + dy * dy
    t = min(1., max(0., -(start[0] * dx + start[1] * dy) / square)) if square else 0.
    return start[0] + dx * t, start[1] + dy * t


def seoul_exclusion_links(path):
    """Read WGS84 line features from an OA-21210 or OA-21213 JSON export."""
    rows = json.loads(path.read_text(encoding='utf-8-sig'))['DATA']
    links = []
    for row in rows:
        if row['node_type'] != 'LINK':
            continue
        wkt = row['lnkg_wkt']
        if not isinstance(wkt, str) or not wkt.startswith('LINESTRING(') or not wkt.endswith(')'):
            raise ValueError('Expected a WGS84 LINESTRING in the exclusion inventory')
        line = [tuple(map(float, pair.split())) for pair in wkt[11:-1].split(',')]
        if len(line) < 2 or any(len(p) != 2 or not (124 <= p[0] <= 132 and 33 <= p[1] <= 40) for p in line):
            raise ValueError('Invalid Korean WGS84 exclusion geometry')
        links.append((int(row['lnkg_id']), line))
    if not links:
        raise ValueError('The exclusion inventory contains no links')
    return links


class GradeSeparatedAreas:
    def __init__(self, network, extra_links=()):
        self.road_ids = set()
        self.segments = defaultdict(set)
        has_layer_table = network.execute("SELECT 1 FROM sqlite_master WHERE name='grade_separated_roads'").fetchone()
        for road_id, line in extra_links:
            self.add(road_id, line)
        if has_layer_table:
            for road_id, geometry in network.execute('''SELECT r.id,r.coordinates FROM roads r
                        JOIN grade_separated_roads g ON r.id=g.road_id'''):
                self.add(road_id, json.loads(geometry))

    def add(self, road_id, line):
        self.road_ids.add(road_id)
        for first, last in zip(line, line[1:]):
            a, b = tuple(first), tuple(last)
            for cell in cells_in(min(a[0], b[0]), min(a[1], b[1]), max(a[0], b[0]), max(a[1], b[1])):
                self.segments[cell].add((a, b))

    def near(self, fix):
        origin = point(fix)
        if not self.segments or abs(origin[1]) >= 89:
            return False
        radius = RADIUS_M + min(15, fix['accuracy_m'])
        for cell in cells_in(*metric_bounds(origin, radius)):
            for a, b in self.segments.get(cell, ()):
                if math.hypot(*nearest_to_origin(local(origin, a), local(origin, b))) <= radius:
                    return True
        return False


def session_headings(observations):
    for index, observation in enumerate(observations):
        here = observation['location']
        if here['heading_deg'] is not None and (here['speed_mps'] or 0) >= .7:
            yield here['heading_deg'], 'gps'
            continue

        def neighbor(step):
            i = index + step
            while 0 <= i < len(observations):
                fix = observations[i]['location']
                if abs(fix['timestamp_ms'] - here['timestamp_ms']) > MAX_TRACK_GAP_MS:
                    break
                uncertainty = here['accuracy_m'] + fix['accuracy_m']
                if fix['accuracy_m'] <= 15 and math.hypot(*local(point(here), point(fix))) >= max(4, uncertainty):
                    return fix
                i += step
            return None

        before, after = neighbor(-1), neighbor(1)
        if before is None and after is None:
            yield None, None
            continue
        first, last = before or here, after or here
        dx, dy = local(point(first), point(last))
        yield (math.degrees(math.atan2(dx, dy)) % 360, 'track') if math.hypot(dx, dy) >= 4 else (None, None)


def clip_halfplane(a, b, normal):
    sa, sb = (p[0] * normal[0] + p[1] * normal[1] for p in (a, b))
    if sa < 0 and sb < 0:
        return None
    if sa >= 0 and sb >= 0:
        return a, b
    fraction = sa / (sa - sb)
    cut = tuple(x + (y - x) * fraction for x, y in zip(a, b))
    return (a, cut) if sa >= 0 else (cut, b)


def line_intersects_bbox(line, bounds):
    west, south, east, north = bounds
    for a, b in zip(line, line[1:]):
        dx, dy = b[0] - a[0], b[1] - a[1]
        lo, hi = 0., 1.
        for p, q in ((-dx, a[0] - west), (dx, east - a[0]), (-dy, a[1] - south), (dy, north - a[1])):
            if p < 0:
                lo = max(lo, q / p)
            elif p > 0:
                hi = min(hi, q / p)
            elif q < 0:
                break
            if lo > hi:
                break
        else:
            return True
    return False


class WalkwayMatcher:
    def __init__(self, network, excluded_areas=None):
        self.network = network
        self.excluded_areas = excluded_areas if excluded_areas is not None else GradeSeparatedAreas(network)
        self.bounds = network.execute('SELECT MIN(west), MIN(south), MAX(east), MAX(north) FROM roads').fetchone()

    def match_session(self, observations):
        for observation, (heading, source) in zip(observations, session_headings(observations)):
            if heading is None:
                yield 'no_heading', None
            else:
                yield self.match(observation, heading, source)

    def match(self, observation, heading, source):
        fix = observation['location']
        origin = point(fix)
        accuracy = fix['accuracy_m']
        yaw = observation['camera_yaw_deg']
        if accuracy > 15 or not 0 <= observation['captured_at_ms'] - fix['timestamp_ms'] <= 3_000:
            return 'uncertain_fix', None
        if self.excluded_areas.near(fix):
            return 'excluded_grade_separated', None
        if not 60 <= yaw <= 120:
            return 'unsupported_view', None
        if abs(origin[1]) >= 89:
            return 'no_candidate', None
        query_west, query_south, query_east, query_north = metric_bounds(origin, RADIUS_M)
        west, south, east, north = self.bounds
        if west is None or query_east < west or query_west > east or query_north < south or query_south > north:
            return 'no_candidate', None
        cells = cells_in(query_west, query_south, query_east, query_north)
        view = math.radians(heading + yaw)
        side = math.radians(heading + 90)
        normals = [(math.sin(view + offset), math.cos(view + offset)) for offset in (-math.pi / 6, math.pi / 6)]
        normals.append((math.sin(side), math.cos(side)))
        rows = self.network.execute(f'''SELECT r.id, r.coordinates FROM roads r
            WHERE r.id IN (SELECT road_id FROM road_cells WHERE cell_id IN ({','.join('?' for _ in cells)}))
              AND r.crswk = 0 AND r.west <= ? AND r.east >= ? AND r.south <= ? AND r.north >= ?''',
                                    [*cells, query_east, query_west, query_north, query_south])
        candidates = []
        for road_id, coordinates in rows:
            points = [local(origin, coordinate) for coordinate in json.loads(coordinates)]
            lengths = [math.dist(a, b) for a, b in zip(points, points[1:])]
            total, along, best = sum(lengths), 0., None
            for a, b, length in zip(points, points[1:], lengths):
                offset = along
                along += length
                if not length:
                    continue
                part = (a, b)
                for normal in normals:
                    part = clip_halfplane(*part, normal)
                    if part is None:
                        break
                if part is None:
                    continue
                hit = nearest_to_origin(*part)
                gap = math.hypot(*hit)
                track = offset + math.dist(a, hit)
                if gap <= RADIUS_M and (best is None or gap < best[0]):
                    best = (gap, track, total)
            if best is not None:
                candidates.append((*best, road_id))
        if not candidates:
            return 'no_candidate', None
        candidates.sort()
        gap, along, total, road_id = candidates[0]
        if road_id in self.excluded_areas.road_ids:
            return 'excluded_grade_separated', None
        if len(candidates) > 1 and candidates[1][0] - gap <= max(3, 2 * accuracy):
            return 'ambiguous_link', None
        if gap <= accuracy or min(along, total - along) <= max(2, accuracy):
            return 'uncertain_boundary', None
        return 'matched', {'road_id': road_id, 'distance_m': round(gap, 2), 'fraction': round(along / total, 6),
                           'heading_source': source, 'layer_inventory_available': bool(self.excluded_areas.road_ids)}

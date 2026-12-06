"""Persist completed field sessions and their confirmed walking-link states."""

from collections import Counter, defaultdict
from contextlib import closing
import hashlib
import json
import math
from pathlib import Path
import re
import sqlite3
import time

from .walkability_match import GradeSeparatedAreas, WalkwayMatcher, line_intersects_bbox


VIEW_LIMIT = 1000
MAX_VIEW_DEGREES = .05
MAX_SESSION_UPLOADS = 100_000
ID = re.compile(r'[0-9a-f]{32}')
VERDICTS = ('passable', 'blocked', 'hold')
# Apps only need links they must avoid. Routing still reads every confirmed state.
PUBLIC_STATUSES = ('blocked',)


class WalkabilityError(ValueError):
    def __init__(self, status, code):
        self.status, self.code = status, code
        super().__init__(code)


def network_sha256(network):
    checksum = hashlib.sha256()
    for row in network.execute('SELECT id,bgng_lnkg_id,end_lnkg_id,crswk,coordinates FROM roads ORDER BY id'):
        checksum.update(json.dumps(row, ensure_ascii=False, separators=(',', ':')).encode('utf-8') + b'\n')
    return checksum.hexdigest()


def valid_secret(value):
    return isinstance(value, str) and bool(re.fullmatch(r'[!-~]{16,128}', value))


def validate_event(body, now_ms):
    def require(condition):
        if not condition:
            raise WalkabilityError(422, 'invalid_observation')

    def number(value, lo, hi):
        return type(value) in (float, int) and lo <= value <= hi

    def timestamp(value):
        return type(value) is int and 0 < value <= now_ms + 120_000

    require(isinstance(body, dict) and type(body.get('version')) is int and body['version'] == 1)
    for key in ('id', 'session_id'):
        require(isinstance(body.get(key), str) and ID.fullmatch(body[key]))
    board_id = body.get('board_id')
    require(isinstance(board_id, str) and 0 < len(board_id) <= 64)
    kind = body.get('kind')
    event = {key: body[key] for key in ('version', 'id', 'board_id', 'session_id', 'kind') if key in body}
    if kind == 'session_complete':
        count = body.get('observation_count')
        end = body.get('completed_at_ms')
        require(type(count) is int and 0 <= count <= MAX_SESSION_UPLOADS and timestamp(end))
        return dict(event, observation_count=count, completed_at_ms=end)

    require(kind in ('classification', 'capture_test') and timestamp(body.get('captured_at_ms')))
    yaw = body.get('camera_yaw_deg')
    require(number(yaw, -180, 180))
    location = body.get('location')
    require(isinstance(location, dict) and timestamp(location.get('timestamp_ms')))
    bounds = {'longitude': (-180, 180), 'latitude': (-90, 90), 'accuracy_m': (0, 100_000),
              'speed_mps': (0, 200), 'heading_deg': (0, 360)}
    for key, (lo, hi) in bounds.items():
        value = location.get(key)
        require((key in ('speed_mps', 'heading_deg') and value is None) or number(value, lo, hi))
    event.update(captured_at_ms=body['captured_at_ms'], camera_yaw_deg=yaw,
                 location={key: location.get(key) for key in ('timestamp_ms', *bounds)})
    if 'sequence' in body:
        sequence = body['sequence']
        require(type(sequence) is int and 1 <= sequence <= MAX_SESSION_UPLOADS)
        event['sequence'] = sequence
    if kind == 'classification':
        model = body.get('model_version')
        stage1, stage2, verdict = (body.get(key) for key in ('stage1', 'stage2', 'verdict'))
        require(isinstance(model, str) and 0 < len(model) <= 128)
        require(stage1 in ('assessable', 'unassessable') and verdict in VERDICTS)
        require(stage2 is None or (stage1 == 'assessable' and stage2 in VERDICTS[:2]))
        require(verdict == 'hold' or verdict == stage2)
        require(number(body.get('stage1_score'), 0, 1))
        event.update(model_version=model, stage1=stage1, stage1_score=body['stage1_score'], verdict=verdict)
        if stage2 is not None:
            require(number(body.get('stage2_score'), 0, 1))
            event.update(stage2=stage2, stage2_score=body['stage2_score'])
        if verdict == 'hold':
            reason = 'unassessable' if stage1 == 'unassessable' else 'stage2_low_confidence' if stage2 else 'stage1_low_confidence'
            require(body.get('reason') == reason)
            event['reason'] = reason
    return event


class WalkabilityStore:
    def __init__(self, event_path, network_path, clock=time.time, excluded_links=()):
        self.path = Path(event_path).resolve()
        self.network_path = Path(network_path).resolve(strict=True)
        if self.path == self.network_path or (self.path.exists() and self.path.samefile(self.network_path)):
            raise ValueError('Walkability events require a separate database')
        self.clock = clock
        with self.network_path.open('rb') as source:
            fingerprint = hashlib.file_digest(source, 'sha256').hexdigest()
        with closing(self.connect_network()) as network:
            self.network_sha256 = network_sha256(network)
            self.exclusions = GradeSeparatedAreas(network, excluded_links)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.touch(mode=0o600, exist_ok=True)
        with closing(self.connect()) as db, db:
            db.execute('PRAGMA journal_mode=WAL')
            db.executescript('''
                CREATE TABLE IF NOT EXISTS walkability_metadata (
                    key TEXT PRIMARY KEY, value TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS field_events (
                    id TEXT PRIMARY KEY, board_id TEXT NOT NULL, session_id TEXT NOT NULL,
                    sequence INTEGER, event_time_ms INTEGER NOT NULL, expected_count INTEGER,
                    payload TEXT NOT NULL, match_status TEXT, match_evidence TEXT,
                    UNIQUE(board_id, session_id, sequence)
                );
                CREATE UNIQUE INDEX IF NOT EXISTS field_completion ON field_events (board_id, session_id)
                    WHERE expected_count IS NOT NULL;
                CREATE TABLE IF NOT EXISTS walkability_links (
                    road_id INTEGER PRIMARY KEY, status TEXT NOT NULL CHECK(status IN ('passable','blocked')),
                    observed_at_ms INTEGER NOT NULL, evidence_id TEXT NOT NULL REFERENCES field_events(id)
                );
            ''')
            self.bind_network(db, fingerprint)

    def bind_network(self, db, fingerprint):
        # Statuses refer only to road links. Bind them to the ordered road rows so a static
        # database update that keeps every road (e.g. new crosswalk candidates) keeps them.
        # Older event databases recorded the static file digest; upgrade them only when they
        # are opened with that exact file, then accept files with the same roads.
        saved = dict(db.execute('SELECT key, value FROM walkability_metadata'))
        self.default_legacy_network = saved.get('legacy_roads_sha256')
        self.legacy_networks = json.loads(saved.get('legacy_roads_prefixes', '{}'))
        if self.default_legacy_network:
            self.legacy_networks[self.default_legacy_network] = int(saved['legacy_max_road_id'])
        if not saved:
            db.execute("INSERT INTO walkability_metadata VALUES ('network_sha256', ?)", (fingerprint,))
            saved['network_sha256'] = fingerprint
        roads = saved.get('roads_sha256')
        if roads is None:
            if saved.get('network_sha256') != fingerprint:
                raise ValueError('Walkability event database was created for another walking network file; '
                                 'open it once with that original file before replacing it')
            db.execute("INSERT INTO walkability_metadata VALUES ('roads_sha256', ?)", (self.network_sha256,))
        elif roads != self.network_sha256:
            raise ValueError('Walkability event database belongs to a different walking network')

    def connect(self, read_only=False):
        mode = 'ro' if read_only else 'rw'
        db = sqlite3.connect(f'{self.path.as_uri()}?mode={mode}', uri=True)
        db.execute('PRAGMA foreign_keys=ON')
        return db

    def connect_network(self):
        return sqlite3.connect(f'{self.network_path.as_uri()}?mode=ro', uri=True)

    def record(self, body):
        event = validate_event(body, int(self.clock() * 1000))
        serialized = json.dumps(event, sort_keys=True, separators=(',', ':'), allow_nan=False)
        session = (event['board_id'], event['session_id'])
        sequence = event.get('sequence')
        count = event.get('observation_count')
        stamp = event.get('completed_at_ms', event.get('captured_at_ms'))
        with closing(self.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            existing = db.execute('SELECT payload FROM field_events WHERE id=?', (event['id'],)).fetchone()
            if existing is not None:
                if existing[0] != serialized:
                    raise WalkabilityError(409, 'observation_id_conflict')
                return 200, {'id': event['id']}

            if sequence is not None:
                marker = db.execute('''SELECT expected_count, event_time_ms FROM field_events
                    WHERE board_id=? AND session_id=? AND expected_count IS NOT NULL''', session).fetchone()
                if marker is not None and (sequence > marker[0] or stamp > marker[1]):
                    raise WalkabilityError(409, 'session_boundary_conflict')
            elif count is not None:
                highest, latest = db.execute('''SELECT MAX(sequence), MAX(event_time_ms) FROM field_events
                    WHERE board_id=? AND session_id=? AND sequence IS NOT NULL''', session).fetchone()
                if highest is not None and (highest > count or latest > stamp):
                    raise WalkabilityError(409, 'session_boundary_conflict')
            try:
                db.execute('''INSERT INTO field_events
                    (id, board_id, session_id, sequence, event_time_ms, expected_count, payload)
                    VALUES (?, ?, ?, ?, ?, ?, ?)''', (event['id'], *session, sequence, stamp, count, serialized))
            except sqlite3.IntegrityError:
                raise WalkabilityError(409, 'session_event_conflict') from None

            # Old queues have neither an observation number nor a completion marker.
            if sequence is not None or count is not None:
                self.complete_if_ready(db, session)
        return 201, {'id': event['id']}

    def complete_if_ready(self, db, session):
        marker = db.execute('''SELECT expected_count FROM field_events
            WHERE board_id=? AND session_id=? AND expected_count IS NOT NULL''', session).fetchone()
        if marker is None or marker[0] == 0:
            return
        received, = db.execute('''SELECT COUNT(*) FROM field_events
            WHERE board_id=? AND session_id=? AND sequence IS NOT NULL''', session).fetchone()
        if received != marker[0]:
            return
        observations = [json.loads(row[0]) for row in db.execute('''SELECT payload FROM field_events
            WHERE board_id=? AND session_id=? AND sequence IS NOT NULL ORDER BY sequence''', session)]

        votes = defaultdict(list)
        with closing(self.connect_network()) as network:
            matcher = WalkwayMatcher(network, self.exclusions)
            for observation, (status, evidence) in zip(observations, matcher.match_session(observations)):
                db.execute('UPDATE field_events SET match_status=?, match_evidence=? WHERE id=?',
                           (status, json.dumps(evidence) if evidence else None, observation['id']))
                if evidence and observation.get('verdict') in VERDICTS:
                    votes[evidence['road_id']].append(observation)

        for road_id, observations in votes.items():
            counts = Counter(row['verdict'] for row in observations)
            winner, votes_for_winner = counts.most_common(1)[0]
            if len(observations) < 2 or winner == 'hold' or votes_for_winner * 2 <= len(observations):
                continue
            evidence = max((row for row in observations if row['verdict'] == winner),
                           key=lambda row: (row['captured_at_ms'], row['id']))
            db.execute('''INSERT INTO walkability_links VALUES (?, ?, ?, ?)
                ON CONFLICT(road_id) DO UPDATE SET status=excluded.status,
                    observed_at_ms=excluded.observed_at_ms, evidence_id=excluded.evidence_id
                WHERE excluded.observed_at_ms > walkability_links.observed_at_ms''',
                       (road_id, winner, evidence['captured_at_ms'], evidence['id']))

    def snapshot(self):
        with closing(self.connect(read_only=True)) as db:
            return {road_id: {'road_id': road_id, 'status': status, 'observed_at_ms': stamp}
                    for road_id, status, stamp, payload in db.execute('''SELECT w.road_id,w.status,w.observed_at_ms,f.payload
                        FROM walkability_links w JOIN field_events f ON f.id=w.evidence_id ORDER BY w.road_id''')
                    if self.show_status(road_id, payload)}

    def snapshot_document(self, requested_network=None):
        links = public_links(self.snapshot().values())
        fingerprint = self.network_sha256
        client_network = self.default_legacy_network if requested_network is None else requested_network
        maximum = self.legacy_networks.get(client_network)
        if maximum is not None:
            fingerprint = client_network
            links = [link for link in links if link['road_id'] <= maximum]
        return {'version': 1, 'network_sha256': fingerprint, 'links': links}

    def show_status(self, road_id, payload):
        if not self.exclusions.road_ids:
            return True
        return (road_id not in self.exclusions.road_ids
                and not self.exclusions.near(json.loads(payload)['location']))

    def viewport(self, params):
        try:
            raw = [params[key] for key in ('west', 'south', 'east', 'north')]
            if any(len(values) != 1 for values in raw):
                raise ValueError
            west, south, east, north = bounds = tuple(float(values[0]) for values in raw)
            if not (-180 <= west < east <= 180 and -90 <= south < north <= 90):
                raise ValueError
        except (KeyError, IndexError, TypeError, ValueError):
            raise WalkabilityError(400, 'invalid_bbox') from None
        if max(east - west, north - south) > MAX_VIEW_DEGREES + 1e-9:
            raise WalkabilityError(400, 'bbox_too_large')

        matches = []
        with closing(self.connect(read_only=True)) as db:
            db.execute('ATTACH DATABASE ? AS network', (f'{self.network_path.as_uri()}?mode=ro',))
            rows = db.execute('''SELECT w.road_id,w.status,w.observed_at_ms,r.coordinates,f.payload
                FROM walkability_links w JOIN network.roads r ON w.road_id=r.id
                JOIN field_events f ON f.id=w.evidence_id
                WHERE r.east>=? AND r.west<=? AND r.north>=? AND r.south<=?
                  AND w.status IN (%s)
                ORDER BY w.observed_at_ms DESC,w.road_id''' % ','.join('?' * len(PUBLIC_STATUSES)),
                (west, east, south, north, *PUBLIC_STATUSES))
            for road_id, status, stamp, geometry, payload in rows:
                if self.show_status(road_id, payload) and line_intersects_bbox(json.loads(geometry), bounds):
                    matches.append({'road_id': road_id, 'status': status, 'observed_at_ms': stamp})
                    if len(matches) > VIEW_LIMIT:
                        break
        return {'version': 1, 'links': matches[:VIEW_LIMIT], 'truncated': len(matches) > VIEW_LIMIT}


def public_links(states):
    return [state for state in states if state['status'] in PUBLIC_STATUSES]


def prepare_network_replacement(event_path, current_path, replacement_path, allow_additive=False):
    """Record the road fingerprint while the original static file is still in place."""
    from .routing import check_road_database
    if not Path(event_path).is_file():
        raise ValueError('Walkability event database does not exist')
    check_road_database(replacement_path)
    store = WalkabilityStore(event_path, current_path)
    replacement_uri = Path(replacement_path).resolve(strict=True).as_uri() + '?mode=ro'
    with closing(sqlite3.connect(replacement_uri, uri=True)) as network:
        replacement = network_sha256(network)
        if replacement == store.network_sha256:
            return replacement
        if not allow_additive:
            raise ValueError('The replacement database has different roads; stored statuses would not apply')

        network.execute('ATTACH DATABASE ? AS original', (store.network_path.as_uri() + '?mode=ro',))
        count, maximum = network.execute('SELECT COUNT(*), MAX(id) FROM original.roads').fetchone()
        new_prefix_count = network.execute('SELECT COUNT(*) FROM main.roads WHERE id <= ?', (maximum,)).fetchone()[0]
        changed = network.execute('SELECT * FROM original.roads EXCEPT SELECT * FROM main.roads LIMIT 1').fetchone()
        if not count or changed or new_prefix_count != count:
            raise ValueError('An additive replacement must keep every existing road and append higher road IDs')

    with closing(store.connect()) as db, db:
        changed = db.execute("UPDATE walkability_metadata SET value=? WHERE key='roads_sha256' AND value=?",
                             (replacement, store.network_sha256)).rowcount
        if changed != 1:
            raise ValueError('Walking network binding changed during migration')
        legacy_default = store.default_legacy_network or store.network_sha256
        legacy_networks = {**store.legacy_networks, store.network_sha256: maximum}
        db.executemany('INSERT OR REPLACE INTO walkability_metadata VALUES (?, ?)', (
            ('legacy_roads_sha256', legacy_default),
            ('legacy_max_road_id', str(legacy_networks[legacy_default])),
            ('legacy_roads_prefixes', json.dumps(legacy_networks, separators=(',', ':')))))
    return replacement


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser(description='Prepare a walkability event database before replacing the static walking network.')
    parser.add_argument('events', type=Path, help='existing walkability event database')
    parser.add_argument('current', type=Path, help='static walking network currently used by the server')
    parser.add_argument('replacement', type=Path, help='replacement static walking network')
    parser.add_argument('--allow-additive', action='store_true',
                        help='allow higher road IDs to be appended while keeping all existing rows')
    args = parser.parse_args()
    try:
        print('roads_sha256', prepare_network_replacement(args.events, args.current, args.replacement,
                                                         allow_additive=args.allow_additive))
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.error(str(error))

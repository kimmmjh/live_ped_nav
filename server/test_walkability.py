from contextlib import closing, contextmanager
import hashlib
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
import json
from io import BytesIO
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Thread
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlencode

from rubik_pi.server.access_gateway import Credentials, Gateway, GatewayHandler
from scripts.build_walk_network import build
from server.remote_walkability import RemoteWalkability
from server.routing import RouteService
from server.signals import make_handler
from server.walkability import WalkabilityError, WalkabilityStore, network_sha256, prepare_network_replacement
from server.walkability_match import line_intersects_bbox, seoul_exclusion_links


NOW = 1_795_840_300_000
READ = 'a' * 64
UPLOAD = 'b' * 64
PROXY = 'c' * 64
A, B, C, D = [(127.0001, y) for y in (37.5700, 37.5710, 37.5720, 37.5715)]
D = (127.001, D[1])
ROUTE = {'origin_lon': A[0], 'origin_lat': A[1], 'destination_lon': C[0], 'destination_lat': C[1]}
BBOX = {'west': 127.0, 'south': 37.5711, 'east': 127.0003, 'north': 37.5719}


def create_network(root, extra=()):
    edges = [(100, 1, 2, 100, [A, B]), (123, 2, 3, 100, [B, C]),
             (124, 2, 4, 115, [B, D]), (125, 4, 3, 115, [D, C]), *extra]
    features = [{'properties': {'lnkg_id': road, 'bgng_lnkg_id': u, 'end_lnkg_id': v,
                                 'lnkg_len': length, 'crswk': 0},
                 'geometry': {'type': 'LineString', 'coordinates': line}}
                for road, u, v, length, line in edges]
    source = root / 'network.json'
    source.write_text(json.dumps({'features': features}), encoding='utf-8')
    path = root / 'network.db'
    build(source, path)
    return path


def event(session, index, verdict='blocked', *, stamp=None, legacy=False, lat=37.5714, lon=127.0):
    stamp = (NOW - 100_000 + session * 1000 + index) if stamp is None else stamp
    body = {'version': 1, 'id': f'{session * 100 + index:032x}', 'board_id': 'synthetic',
            'session_id': f'{session:032x}', 'captured_at_ms': stamp, 'camera_yaw_deg': 90,
            'location': {'longitude': lon, 'latitude': lat, 'timestamp_ms': stamp, 'accuracy_m': 2,
                         'speed_mps': 3, 'heading_deg': 0},
            'kind': 'capture_test' if verdict is None else 'classification'}
    if not legacy:
        body['sequence'] = index
    if verdict is not None:
        body.update(model_version='fixture', stage1='assessable', stage1_score=.99, verdict=verdict)
        if verdict == 'hold':
            body['reason'] = 'stage1_low_confidence'
        else:
            body.update(stage2=verdict, stage2_score=.99)
    return body


def end(session, count):
    return {'version': 1, 'id': f'{session * 100 + 99:032x}', 'board_id': 'synthetic',
            'session_id': f'{session:032x}', 'kind': 'session_complete',
            'observation_count': count, 'completed_at_ms': NOW}


def query(params):
    return parse_qs(urlencode(params))


@contextmanager
def serving(server):
    with server:
        worker = Thread(target=server.serve_forever, kwargs={'poll_interval': .03}, daemon=True)
        worker.start()
        try:
            yield server.server_port
        finally:
            server.shutdown()
            worker.join()


def raw_request(port, path, *, body=None, token=None, etag=None):
    headers = {'Authorization': f'Bearer {token}'} if token else {}
    if etag is not None:
        headers['If-None-Match'] = etag
    if body is not None:
        headers['Content-Type'] = 'application/json'
        body = json.dumps(body)
    with closing(HTTPConnection('127.0.0.1', port, timeout=5)) as client:
        client.request('GET' if body is None else 'POST', path, body, headers)
        response = client.getresponse()
        return response.status, response.headers, response.read()


def request(port, path, *, body=None, token=None):
    code, _, raw = raw_request(port, path, body=body, token=token)
    return code, json.loads(raw)


class WalkabilityTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.network = create_network(self.root)
        self.network_hash = hashlib.sha256(self.network.read_bytes()).digest()
        self.store = WalkabilityStore(self.root / 'events.db', self.network, clock=lambda: NOW / 1000)
        self.routing = RouteService(self.network, self.store)
        terrain = patch('server.elevation.TerrainTiles.elevation', return_value=25.0)
        terrain.start()
        self.addCleanup(terrain.stop)

    def tearDown(self):
        self.assertEqual(hashlib.sha256(self.network.read_bytes()).digest(), self.network_hash)

    def complete(self, session, *verdicts):
        for i, verdict in enumerate(verdicts, start=1):
            self.store.record(event(session, i, verdict))
        self.store.record(end(session, len(verdicts)))

    def test_out_of_order_completion_and_idempotency(self):
        marker, first, second = end(1, 2), event(1, 1), event(1, 2)
        self.assertEqual(self.store.record(marker), (201, {'id': marker['id']}))
        self.store.record(second)
        self.store.record(event(3, 1, 'passable', legacy=True))
        self.store.record(event(3, 2, 'passable', legacy=True))
        self.store.record(end(3, 2))
        self.assertEqual(self.store.snapshot(), {})
        self.assertEqual(self.store.record(first)[0], 201)
        self.assertEqual(self.store.record(first)[0], 200)
        self.assertEqual(self.store.record(marker)[0], 200)
        self.assertEqual(self.store.snapshot()[123]['status'], 'blocked')
        for conflicting in ({**first, 'camera_yaw_deg': 80}, {**marker, 'id': 'a' * 32}, event(1, 3)):
            with self.assertRaises(WalkabilityError) as raised:
                self.store.record(conflicting)
            self.assertEqual(raised.exception.status, 409)

    def test_majority_and_older_sessions_do_not_rewind(self):
        self.complete(4, 'blocked', 'blocked', None)
        self.complete(2, 'passable', 'passable')
        self.complete(5, 'passable', 'blocked')
        self.complete(6, 'passable', 'hold', 'hold')
        self.complete(7, 'passable', None)
        self.assertEqual(self.store.snapshot()[123]['status'], 'blocked')
        self.complete(8, 'passable', 'passable', 'hold')
        relation = self.store.snapshot()[123]
        self.assertEqual(relation['status'], 'passable')
        self.assertEqual(relation['observed_at_ms'], event(8, 2, 'passable')['captured_at_ms'])

    def test_routes_detour_no_route_and_read_failure(self):
        legacy = RouteService(self.network)
        self.assertNotIn('walkability', legacy.get(query(ROUTE))[1]['routes'][0])
        self.complete(10, 'passable', 'passable')
        code, result = self.routing.get(query(ROUTE))
        self.assertEqual(code, 200)
        self.assertEqual(self.store.snapshot()[123]['status'], 'passable')
        self.assertEqual(result['routes'][0]['walkability'], [])
        self.complete(11, 'blocked', 'blocked')
        code, result = self.routing.get(query(ROUTE))
        self.assertEqual(code, 200)
        for path in result['routes']:
            self.assertEqual([link['id'] for link in path['links']], [100, 124, 125])
            self.assertEqual(path['walkability'], [])
        self.assertEqual(self.routing.get(query({**ROUTE, 'destination_lat': 37.5715}))[0], 404)
        with closing(self.store.connect()) as db, db:
            db.execute('DROP TABLE walkability_links')
        self.assertEqual(self.routing.get(query(ROUTE))[0], 503)
        self.assertEqual(legacy.get(query(ROUTE))[0], 200)

    def test_apps_receive_only_blocked_links(self):
        self.complete(1, 'blocked', 'blocked')
        blocked = self.store.snapshot()[123]
        self.assertEqual(blocked['status'], 'blocked')
        self.assertEqual(self.store.snapshot_document()['links'], [blocked])
        self.assertEqual(self.store.viewport(query(BBOX)), {'version': 1, 'links': [blocked], 'truncated': False})
        self.complete(2, 'passable', 'passable')
        self.assertEqual(self.store.snapshot()[123]['status'], 'passable')
        self.assertEqual(self.store.snapshot_document()['links'], [])
        self.assertEqual(self.store.viewport(query(BBOX)), {'version': 1, 'links': [], 'truncated': False})
        with patch('server.walkability.VIEW_LIMIT', 0):
            self.assertFalse(self.store.viewport(query(BBOX))['truncated'])

    def test_simulated_closure_is_request_local(self):
        code, simulated = self.routing.get(query({**ROUTE, 'test_blocked': '123'}))
        self.assertEqual(code, 200)
        for route in simulated['routes']:
            self.assertNotIn(123, [link['id'] for link in route['links']])
        self.assertEqual(self.store.snapshot(), {})
        code, normal = self.routing.get(query(ROUTE))
        self.assertEqual(code, 200)
        self.assertIn(123, [link['id'] for link in normal['routes'][0]['links']])
        self.assertEqual(self.routing.get(query({**ROUTE, 'test_blocked': 'x'}))[0], 400)

    def test_bbox_exact_geometry_and_truncation(self):
        self.complete(1, 'blocked', 'blocked')
        self.assertFalse(line_intersects_bbox([(0, 1), (1, 0)], (.8, .8, .9, .9)))
        self.assertTrue(line_intersects_bbox([(0, 1), (1, 0)], (.4, .4, .6, .6)))
        expected = {'version': 1, 'links': [self.store.snapshot()[123]], 'truncated': False}
        self.assertEqual(self.store.viewport(query(BBOX)), expected)
        with patch('server.walkability.VIEW_LIMIT', 0):
            self.assertEqual(self.store.viewport(query(BBOX)), {'version': 1, 'links': [], 'truncated': True})
        self.assertEqual(self.store.viewport(query({**BBOX, 'south': 37.5721, 'north': 37.5722}))['links'], [])
        for bad in ({**BBOX, 'east': 128}, {**BBOX, 'north': 'nan'}, {**query(BBOX), 'west': ['127', '128']}):
            with self.assertRaises(WalkabilityError):
                self.store.viewport(bad if isinstance(bad['west'], list) else query(bad))

    def test_ambiguous_parallel_and_tagged_layer_remain_unconfirmed(self):
        for layer_only in (False, True):
            folder = self.root / f'layer-{layer_only}'
            folder.mkdir()
            extra = () if layer_only else ((777, 12, 13, 100, [(127.000105, B[1]), (127.000105, C[1])]),)
            network = create_network(folder, extra)
            if layer_only:
                with closing(sqlite3.connect(network)) as db, db:
                    db.execute('CREATE TABLE grade_separated_roads (road_id INTEGER PRIMARY KEY)')
                    db.execute('INSERT INTO grade_separated_roads VALUES (123)')
            store = WalkabilityStore(folder / 'events.db', network, clock=lambda: NOW / 1000)
            for item in (event(1, 1), event(1, 2), end(1, 2)):
                store.record(item)
            self.assertEqual(store.snapshot(), {})
            with closing(store.connect(read_only=True)) as db:
                reasons = db.execute('SELECT DISTINCT match_status FROM field_events WHERE sequence IS NOT NULL').fetchall()
                self.assertEqual(reasons, [('excluded_grade_separated' if layer_only else 'ambiguous_link',)])

    def test_separate_facilities_exclude_nearby_ground_votes_and_prior_statuses(self):
        self.complete(1, 'blocked', 'blocked')
        self.assertEqual(self.store.snapshot()[123]['status'], 'blocked')
        self.assertNotIn(123, [link['id'] for link in self.routing.get(query(ROUTE))[1]['links']])

        # The underpass is behind the camera and has no matching road ID in the fixed graph.
        inventory = self.root / 'underpass.json'
        inventory.write_text(json.dumps({'DATA': [
            {'node_type': 'NODE'},
            {'node_type': 'LINK', 'lnkg_id': '9000',
             'lnkg_wkt': 'LINESTRING(126.9998 37.5712,126.9998 37.5718)'},
        ]}), encoding='utf-8')
        self.store = WalkabilityStore(self.store.path, self.network, clock=lambda: NOW / 1000,
                                      excluded_links=seoul_exclusion_links(inventory))
        self.complete(2, 'blocked', 'blocked')
        self.assertEqual(self.store.snapshot(), {})
        self.assertEqual(self.store.viewport(query(BBOX))['links'], [])
        self.assertEqual(self.store.snapshot_document()['links'], [])
        self.routing = RouteService(self.network, self.store)
        code, route = self.routing.get(query(ROUTE))
        self.assertEqual(code, 200)
        self.assertIn(123, [link['id'] for link in route['links']])
        with closing(self.store.connect(read_only=True)) as db:
            saved = db.execute('SELECT match_status FROM field_events WHERE id=?', (event(2, 1)['id'],)).fetchone()
            self.assertEqual(saved, ('excluded_grade_separated',))

        for i in (1, 2):
            self.store.record(event(3, i, 'passable', lat=37.5704))
        self.store.record(end(3, 2))
        self.assertEqual(set(self.store.snapshot()), {100})

    def test_remote_snapshot_drives_map_and_routing(self):
        field = make_handler(Mock(), walkability=self.store, read_proxy_token=READ)
        with serving(ThreadingHTTPServer(('127.0.0.1', 0), field)) as upstream:
            url = f'http://127.0.0.1:{upstream}/v1/walkability/snapshot'
            source = RemoteWalkability(url, READ, self.store.network_sha256)
            navigation = make_handler(Mock(), routing=RouteService(self.network, source),
                                      snapshot_source=source, read_proxy_token=PROXY)
            with serving(ThreadingHTTPServer(('127.0.0.1', 0), navigation)) as port:
                for session, verdict in [(1, 'blocked'), (2, 'passable')]:
                    self.complete(session, verdict, verdict)
                    source.refresh_at = 0
                    status, document = request(port, '/v1/walkability/snapshot', token=PROXY)
                    self.assertEqual(status, 200)
                    self.assertEqual(document, self.store.snapshot_document())
                    source.refresh_at = 0  # the route read revalidates with If-None-Match
                    status, result = request(port, '/routes?' + urlencode(ROUTE))
                    self.assertEqual(status, 200)
                    route_ids = [[link['id'] for link in path['links']] for path in result['routes']]
                    if verdict == 'blocked':
                        self.assertTrue(all(123 not in ids for ids in route_ids))
                    else:
                        self.assertIn(123, route_ids[0])
                source.network_hash = 'different'
                source.etag = None
                source.refresh_at = 0
                self.assertEqual(request(port, '/routes?' + urlencode(ROUTE))[0], 503)

    def test_gateway_keeps_upload_and_read_separate(self):
        creds = Credentials(self.root / 'access.db')
        creds.set_read_key(READ)
        handler = make_handler(Mock(), routing=self.routing, walkability=self.store, upload_token=UPLOAD, read_proxy_token=PROXY)
        with serving(ThreadingHTTPServer(('127.0.0.1', 0), handler)) as backend:
            with serving(Gateway(('127.0.0.1', 0), creds, backend, PROXY, UPLOAD)) as gateway:
                view = '/v1/walkability?' + urlencode(BBOX)
                self.assertEqual(request(gateway, view)[0], 401)
                self.assertEqual(request(gateway, view, token=UPLOAD)[0], 401)
                self.assertEqual(request(backend, view, token=READ)[0], 401)
                path = '/v1/observations'
                first = event(1, 1)
                self.assertEqual(request(gateway, path, token=READ, body=first)[0], 401)
                self.assertEqual(request(gateway, path, token=PROXY, body=first)[0], 401)
                self.assertEqual(request(backend, path, token=PROXY, body=first)[0], 401)
                for item in (first, event(1, 2), end(1, 2)):
                    self.assertEqual(request(gateway, path, token=UPLOAD, body=item), (201, {'id': item['id']}))
                self.assertEqual(request(gateway, view, token=READ), (200, self.store.viewport(query(BBOX))))
                self.assertEqual(request(gateway, '/routes?' + urlencode(ROUTE), token=READ)[0], 200)
                with closing(self.store.connect()) as db, db:
                    db.execute('DROP TABLE walkability_links')
                self.assertEqual(request(gateway, view, token=READ)[0], 503)
                self.assertEqual(request(gateway, path, token=UPLOAD, body=event(2, 1))[0], 201)
                self.assertEqual(request(gateway, path, token=UPLOAD, body=event(2, 2))[0], 201)
                self.assertEqual(request(gateway, path, token=UPLOAD, body=end(2, 2))[0], 503)
                with closing(self.store.connect(read_only=True)) as db:
                    self.assertIsNone(db.execute('SELECT id FROM field_events WHERE id=?', (end(2, 2)['id'],)).fetchone())

    def test_direct_server_without_read_token_serves_reads_but_guards_uploads(self):
        handler = make_handler(Mock(), routing=self.routing, walkability=self.store, upload_token=UPLOAD)
        with serving(ThreadingHTTPServer(('127.0.0.1', 0), handler)) as backend:
            view = '/v1/walkability?' + urlencode(BBOX)
            self.assertEqual(request(backend, view), (200, self.store.viewport(query(BBOX))))
            self.assertEqual(request(backend, '/v1/walkability/snapshot')[0], 200)
            first = event(1, 1)
            self.assertEqual(request(backend, '/v1/observations', body=first)[0], 401)
            self.assertEqual(request(backend, '/v1/observations', token=UPLOAD, body=first), (201, {'id': first['id']}))

    def test_gateway_forwards_subway_arrivals_for_registered_apps(self):
        creds = Credentials(self.root / 'subway-access.db')
        creds.set_read_key(READ)
        subway = Mock()
        subway.get.return_value = (200, {'directions': []})
        handler = make_handler(Mock(), None, self.routing, subway, walkability=self.store,
                               upload_token=UPLOAD, read_proxy_token=PROXY)
        with serving(ThreadingHTTPServer(('127.0.0.1', 0), handler)) as backend:
            with serving(Gateway(('127.0.0.1', 0), creds, backend, PROXY, UPLOAD)) as gateway:
                path = '/subway/arrivals?' + urlencode({'station': '강남'})
                self.assertEqual(request(gateway, path)[0], 401)
                self.assertEqual(request(gateway, path, token=UPLOAD)[0], 401)
                subway.get.assert_not_called()
                self.assertEqual(request(gateway, path, token=READ), (200, {'directions': []}))
                subway.get.assert_called_once_with('강남')

    def test_gateway_rejects_read_and_proxy_tokens_before_forwarding_upload(self):
        payload = json.dumps(event(1, 1)).encode()
        for token in (READ, PROXY, UPLOAD):
            with self.subTest(upload=token == UPLOAD):
                handler = object.__new__(GatewayHandler)
                handler.path = '/v1/observations'
                handler.server = SimpleNamespace(upload_token=UPLOAD)
                handler.headers = {'Content-Length': str(len(payload)), 'Authorization': f'Bearer {token}'}
                handler.rfile = BytesIO(payload)
                handler.json_reply = Mock()
                handler.proxy = Mock()
                handler.do_POST()
                self.assertEqual(handler.rfile.tell(), len(payload))
                if token == UPLOAD:
                    handler.proxy.assert_called_once_with('POST', handler.path, payload, {
                        'Content-Type': 'application/json', 'Authorization': f'Bearer {UPLOAD}',
                    })
                    handler.json_reply.assert_not_called()
                else:
                    self.assertEqual(handler.json_reply.call_args.args[0], 401)
                    handler.proxy.assert_not_called()

    def test_snapshot_uses_ordered_network_rows_instead_of_database_bytes(self):
        with closing(self.store.connect_network()) as db:
            rows = db.execute('SELECT id,bgng_lnkg_id,end_lnkg_id,crswk,coordinates FROM roads ORDER BY id').fetchall()
        expected = hashlib.sha256(('\n'.join(json.dumps(list(row), ensure_ascii=False, separators=(',', ':'))
                                               for row in rows) + '\n').encode('utf-8')).hexdigest()
        self.assertEqual(self.store.network_sha256, expected)
        other = self.root / 'same-network.db'
        other.write_bytes(self.network.read_bytes())
        with closing(sqlite3.connect(other)) as db, db:
            db.execute('CREATE TABLE unrelated_environment_metadata (value TEXT)')
            db.execute("INSERT INTO unrelated_environment_metadata VALUES ('extra data')")
        self.assertNotEqual(other.read_bytes(), self.network.read_bytes())
        with closing(sqlite3.connect(other)) as db:
            self.assertEqual(network_sha256(db), expected)
        with patch('server.walkability.network_sha256', side_effect=AssertionError):
            self.assertEqual(self.store.snapshot_document()['network_sha256'], expected)

    def test_events_survive_static_database_update_with_the_same_roads(self):
        self.complete(1, 'blocked', 'blocked')
        updated = self.root / 'updated-network.db'
        updated.write_bytes(self.network.read_bytes())
        with closing(sqlite3.connect(updated)) as db, db:
            db.execute('CREATE TABLE crosswalk_review (facility_id TEXT)')  # e.g. new crosswalk candidates
        reopened = WalkabilityStore(self.root / 'events.db', updated, clock=lambda: NOW / 1000)
        self.assertEqual(reopened.snapshot(), self.store.snapshot())

        other_root = self.root / 'changed'
        other_root.mkdir()
        changed = create_network(other_root, extra=[(126, 3, 5, 50, [C, (127.0002, 37.5725)])])
        with self.assertRaisesRegex(ValueError, 'different walking network'):
            WalkabilityStore(self.root / 'events.db', changed)

    def test_legacy_file_digest_upgrades_only_with_its_original_file(self):
        legacy = self.root / 'legacy-events.db'
        WalkabilityStore(legacy, self.network)
        with closing(sqlite3.connect(legacy)) as db, db:
            db.execute("DELETE FROM walkability_metadata WHERE key='roads_sha256'")
        copy = self.root / 'copy-network.db'
        copy.write_bytes(self.network.read_bytes())
        with closing(sqlite3.connect(copy)) as db, db:
            db.execute('CREATE TABLE crosswalk_review (facility_id TEXT)')
        with self.assertRaisesRegex(ValueError, 'original file'):
            WalkabilityStore(legacy, copy)
        with self.assertRaisesRegex(ValueError, 'does not exist'):
            prepare_network_replacement(self.root / 'missing-events.db', self.network, copy)
        self.assertFalse((self.root / 'missing-events.db').exists())
        other_root = self.root / 'other'
        other_root.mkdir()
        other = create_network(other_root, extra=[(126, 3, 5, 50, [C, (127.0002, 37.5725)])])
        with self.assertRaisesRegex(ValueError, 'different roads'):
            prepare_network_replacement(legacy, self.network, other)
        self.assertEqual(prepare_network_replacement(legacy, self.network, copy), self.store.network_sha256)
        with closing(sqlite3.connect(legacy)) as db:
            saved = dict(db.execute('SELECT key, value FROM walkability_metadata'))
        self.assertEqual(saved['network_sha256'], hashlib.sha256(self.network.read_bytes()).hexdigest())
        self.assertEqual(saved['roads_sha256'], self.store.network_sha256)
        WalkabilityStore(legacy, copy)

    def test_additive_migration_preserves_status_and_serves_legacy_and_current_snapshots(self):
        self.complete(1, 'blocked', 'blocked')
        prior = self.store.snapshot_document()
        other_root = self.root / 'additions'
        other_root.mkdir()
        added = [(126, 10, 11, 100, [(127.01, B[1]), (127.01, C[1])])]
        replacement = create_network(other_root, extra=added)
        with closing(sqlite3.connect(replacement)) as db, db:
            db.execute('UPDATE roads SET lnkg_len=90 WHERE id=123')
        with self.assertRaisesRegex(ValueError, 'keep every existing road'):
            prepare_network_replacement(self.store.path, self.network, replacement, allow_additive=True)
        self.assertEqual(WalkabilityStore(self.store.path, self.network).snapshot_document(), prior)

        replacement = create_network(other_root, extra=added)
        current = prepare_network_replacement(self.store.path, self.network, replacement, allow_additive=True)
        migrated = WalkabilityStore(self.store.path, replacement, clock=lambda: NOW / 1000)
        self.assertEqual(migrated.snapshot_document(), prior)
        for index in (1, 2):
            migrated.record(event(2, index, lon=127.0099))
        migrated.record(end(2, 2))
        handler = make_handler(Mock(), walkability=migrated)
        with serving(ThreadingHTTPServer(('127.0.0.1', 0), handler)) as backend:
            path = '/v1/walkability/snapshot'
            self.assertEqual(request(backend, path), (200, prior))
            # A navigation server on the new network reads that network from the upstream on its own.
            remote = RemoteWalkability(f'http://127.0.0.1:{backend}{path}', None, current)
            self.assertEqual(sorted(remote.snapshot()), [123, 126])
            code, full = request(backend, f'{path}?network_sha256={current}')
            self.assertEqual(code, 200)
            self.assertEqual(full['network_sha256'], current)
            self.assertEqual([link['road_id'] for link in full['links']], [123, 126])

        newest_root = self.root / 'second-addition'
        newest_root.mkdir()
        newest = create_network(newest_root, extra=[*added, (127, 12, 13, 100, [(127.02, B[1]), (127.02, C[1])])])
        latest = prepare_network_replacement(self.store.path, replacement, newest, allow_additive=True)
        migrated = WalkabilityStore(self.store.path, newest, clock=lambda: NOW / 1000)
        for index in (1, 2):
            migrated.record(event(3, index, lon=127.0199))
        migrated.record(end(3, 2))
        self.assertEqual(migrated.snapshot_document(), prior)
        self.assertEqual(migrated.snapshot_document(current), full)
        self.assertEqual([link['road_id'] for link in migrated.snapshot_document(latest)['links']], [123, 126, 127])

    def test_snapshot_auth_etag_latest_data_and_unavailable_storage(self):
        cred = Credentials(self.root / 'snapshot-auth.db')
        cred.set_read_key(READ)
        path = '/v1/walkability/snapshot'
        handler = make_handler(Mock(), routing=self.routing, walkability=self.store, read_proxy_token=PROXY)
        with serving(ThreadingHTTPServer(('127.0.0.1', 0), handler)) as backend:
            with serving(Gateway(('127.0.0.1', 0), cred, backend, PROXY, UPLOAD)) as gateway:
                self.assertEqual(raw_request(gateway, path, etag='*')[0], 401)
                self.assertEqual(raw_request(gateway, path, etag='*', token=UPLOAD)[0], 401)
                self.assertEqual(raw_request(backend, path, token=READ)[0], 401)
                code, headers, raw = raw_request(gateway, path, token=READ)
                self.assertEqual(code, 200)
                empty_tag = headers['ETag']
                self.assertEqual(empty_tag, f'"{hashlib.sha256(raw).hexdigest()}"')
                self.assertEqual(headers['Cache-Control'], 'private, no-cache')
                self.assertEqual(json.loads(raw), {'version': 1, 'network_sha256': self.store.network_sha256,
                                                    'links': []})
                code, headers, raw = raw_request(gateway, path, token=READ, etag=f'"old", W/{empty_tag}')
                self.assertEqual((code, raw, headers['ETag'], headers.get('Content-Length')), (304, b'', empty_tag, None))
                self.complete(1, 'blocked', 'blocked')
                code, headers, raw = raw_request(gateway, path, token=READ, etag=empty_tag)
                self.assertEqual(code, 200)
                self.assertNotEqual(headers['ETag'], empty_tag)
                self.assertEqual(headers['ETag'], f'"{hashlib.sha256(raw).hexdigest()}"')
                self.assertEqual(json.loads(raw), {'version': 1, 'network_sha256': self.store.network_sha256,
                                                    'links': [self.store.snapshot()[123]]})
                with closing(self.store.connect()) as db, db:
                    db.execute('DROP TABLE walkability_links')
                self.assertEqual(raw_request(gateway, path, token=READ, etag='*')[0], 503)

        with serving(ThreadingHTTPServer(('127.0.0.1', 0), make_handler(Mock()))) as backend:
            with serving(Gateway(('127.0.0.1', 0), cred, backend, PROXY)) as gateway:
                self.assertEqual(request(gateway, path, token=READ)[0], 404)
            with serving(Gateway(('127.0.0.1', 0), cred, backend)) as gateway:
                self.assertEqual(request(gateway, path, token=READ)[0], 404)


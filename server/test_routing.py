import json
import io
from unittest.mock import Mock, patch
from pathlib import Path
import tempfile
import unittest
from scripts.build_walk_network import build
from scripts.add_daehwa_walk_links import supplement
import sqlite3
from server.routing import RouteService, WalkingGraph, RouteError, check_road_database, slice_line
from server.signals import make_handler


class RoutingTests(unittest.TestCase):
    def setUp(self):
        terrain = patch("server.elevation.TerrainTiles.elevation", return_value=25.0)
        terrain.start()
        self.addCleanup(terrain.stop)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = Path(self.tmp.name)
        self.path = root / 'walk.db'
        # Two alternatives between B and C; 20+20 is shorter than direct 100.
        self.a, self.b, self.c, self.d = [126.94, 37.57], [126.941, 37.57], [126.942, 37.57], [126.9415, 37.571]
        edges = [(10, 1, 2, 100, [self.a, self.b]), (11, 2, 3, 100, [self.b, self.c]),
                 (12, 2, 4, 20, [self.b, self.d]), (13, 4, 3, 20, [self.d, self.c]),
                 (14, 5, 6, 50, [[126.95, 37.57], [126.951, 37.57]])]
        features = [{'properties': {'lnkg_id': i, 'bgng_lnkg_id': u, 'end_lnkg_id': v,
                     'lnkg_len': length, 'crswk': int(i == 12)},
                     'geometry': {'type': 'LineString', 'coordinates': coords}} for i, u, v, length, coords in edges]
        source = root / 'walk.json'
        source.write_text(json.dumps({'features': features}))
        build(source, self.path)
        self.graph = WalkingGraph(self.path)

    def test_startup_check_rejects_candidates_without_edge_projection(self):
        check_road_database(self.path)
        with sqlite3.connect(self.path) as db:
            db.execute('CREATE TABLE crosswalk_road_candidates (facility_id TEXT, road_id INTEGER, rank INTEGER, '
                       'distance_m REAL, fraction REAL)')
        db.close()
        with self.assertRaisesRegex(ValueError, 'projected_latitude, projected_longitude, status'):
            check_road_database(self.path)
        with sqlite3.connect(self.path) as db:
            for column in ('projected_longitude REAL', 'projected_latitude REAL', 'status TEXT'):
                db.execute(f'ALTER TABLE crosswalk_road_candidates ADD COLUMN {column}')
        db.close()
        check_road_database(self.path)
        with self.assertRaises(FileNotFoundError):
            check_road_database(self.path.with_name('missing.db'))

    def test_shortest_route_and_reverse_geometry(self):
        result = self.graph.route(self.a, self.c)
        self.assertEqual(result['distance_m'], 140)
        self.assertEqual([x['id'] for x in result['links']], [10, 12, 13])
        self.assertEqual(result['coordinates'], [self.a, self.b, self.d, self.c])
        reverse = self.graph.route(self.c, self.a)
        self.assertEqual(reverse['distance_m'], 140)
        self.assertEqual(reverse['coordinates'], list(reversed(result['coordinates'])))

    def test_alternatives_keep_criteria_and_report_unpenalized_distance(self):
        routes = self.graph.alternatives(self.a, self.c)
        self.assertEqual([r['distance_m'] for r in routes], [140, 200, 200])
        self.assertEqual(len(routes[0]['crosswalks']), 1)
        self.assertEqual(routes[1]['crosswalks'], [])
        self.assertEqual(len(self.graph.alternatives(self.a, self.a)), 5)
        self.assertEqual(self.graph.route(self.a, self.c)['distance_m'], 140)

    def test_mid_segment_same_edge_and_zero_distance(self):
        start, end = [126.94025, 37.57], [126.94075, 37.57]
        result = self.graph.route(start, end)
        self.assertEqual(result['distance_m'], 50)
        self.assertEqual(result['coordinates'], [start, end])
        self.assertEqual(self.graph.route(start, start)['distance_m'], 0)

    def test_alley_joins_existing_road_without_bypassing_a_closure(self):
        junction, destination = [126.9405, 37.57], [126.9405, 37.5708]
        with sqlite3.connect(self.path) as db:
            db.execute('UPDATE roads SET coordinates = ? WHERE id = 10', (json.dumps([self.a, junction, self.b]),))
        db.close()
        source = self.path.with_name('alley.geojson')
        source.write_text(json.dumps({
            'features': [{'properties': {'lnkg_id': 15, 'bgng_lnkg_id': 7, 'end_lnkg_id': 8,
                                        'lnkg_len': 90, 'crswk': 0},
                          'geometry': {'type': 'LineString', 'coordinates': [junction, destination]}}],
            'road_junctions': [{'road_id': 10, 'vertex_index': 1, 'node_id': 7}],
        }))
        expanded = self.path.with_name('expanded.db')
        supplement(self.path, expanded, source)
        graph = WalkingGraph(expanded)
        forward = graph.route(self.a, destination)
        reverse = graph.route(destination, self.a)
        self.assertEqual(forward['distance_m'], 140)
        self.assertEqual(forward['coordinates'], [self.a, junction, destination])
        self.assertEqual(reverse['coordinates'], list(reversed(forward['coordinates'])))
        self.assertEqual([link['id'] for link in forward['links']], [10, 15])
        self.assertAlmostEqual(forward['links'][0]['to_fraction'], .5)
        with self.assertRaises(RouteError):
            graph.route(self.a, destination, blocked={10})

    def test_disconnected_and_outside(self):
        with self.assertRaises(RouteError):
            self.graph.route(self.a, [126.9505, 37.57])
        with self.assertRaises(RouteError):
            self.graph.route(self.a, [127.5, 38])

    def test_snaps_to_line_not_vertex_and_preserves_bends(self):
        result = self.graph.route([126.9405, 37.5701], self.c)
        self.assertAlmostEqual(result['snapped_origin']['coordinates'][0], 126.9405)
        self.assertEqual(result['distance_m'], 90)
        self.assertGreater(result['snapped_origin']['distance_m'], 10)
        coords = [self.a, self.b, self.d]
        self.assertEqual(slice_line(coords, 1, 0), list(reversed(coords)))

    def test_http_handler_returns_route_json_without_signal_calls(self):
        signals = Mock()
        handler_type = make_handler(signals, routing=RouteService(self.path))
        handler = object.__new__(handler_type)
        handler.path = '/routes?origin_lon=126.94&origin_lat=37.57&destination_lon=126.942&destination_lat=37.57'
        handler.wfile = io.BytesIO()
        handler.send_response = Mock()
        handler.send_header = Mock()
        handler.end_headers = Mock()
        handler.do_GET()
        handler.send_response.assert_called_once_with(200)
        data = json.loads(handler.wfile.getvalue())
        self.assertEqual(data['distance_m'], 140, 'Full distance cost outweighs crossing/turn savings on this detour')
        shortest = next(route for route in data['routes'] if route['strategies'] == ['distance'])
        self.assertEqual(shortest['distance_m'], 140)
        self.assertTrue(all(route['elevation']['status'] == 'ready' for route in data['routes']))
        signals.get.assert_not_called()

    def test_invalid_coordinates_busy_and_missing_db(self):
        service = RouteService(self.path)
        self.assertEqual(service.get({})[0], 400)
        params = dict(origin_lon=['126.94'], origin_lat=['37.57'], destination_lon=['126.942'], destination_lat=['37.57'])
        for value in ('nan', 'inf', '181'):
            self.assertEqual(service.get({**params, 'origin_lon': [value]})[0], 400)
        service.lock.acquire()
        self.assertEqual(service.get(params)[0], 503)
        service.lock.release()
        self.assertEqual(service.get(params)[0], 200)
        self.assertEqual(RouteService(self.path.parent / 'missing.db').get(params)[0], 503)

if __name__ == '__main__':
    unittest.main()

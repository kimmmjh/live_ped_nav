import json
from pathlib import Path
import tempfile
import unittest
from export_intersections import merge_catalog, DataError


def row(id, lat=37.5):
    return {'itstId': id, 'itstNm': '테스트 교차로', 'mapCtptIntLat': lat, 'mapCtptIntLot': 127.0}


class ExportTests(unittest.TestCase):
    def test_merge_pages_repeated_ids_and_invalid_coordinates(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'locations.json'
            merge_catalog(path, [row('1'), row('2', 999)], 1, 10000)
            result = merge_catalog(path, [row('1', 37.6), row('3')], 2, 10000)
            self.assertEqual(result['count'], 2)
            self.assertEqual(result['locations']['1']['latitude'], 37.6)
            self.assertEqual(result['fetches'][0]['invalid_rows'], 1)
            self.assertEqual(result['coverage'], 'unverified')
            self.assertEqual(json.loads(path.read_text()), result)

    def test_error_envelope_preserves_file(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'locations.json'
            merge_catalog(path, [row('1')], 1, 100)
            before = path.read_bytes()
            with self.assertRaises(DataError):
                merge_catalog(path, {'error':'Unauthorized'}, 2, 100)
            self.assertEqual(path.read_bytes(), before)

    def test_demo_uses_catalog_without_location_api(self):
        from live_signal_map import Client, MAP_URL
        from unittest.mock import Mock
        client = Client('signal-key', None, catalog={'1':{'name':'테스트','latitude':37.5,'longitude':127}})
        client.session.get = Mock(side_effect=AssertionError('No location request expected'))
        self.assertEqual(client.fetch(MAP_URL,'1')['mapCtptIntLat'],37.5)
        with self.assertRaises(DataError): client.fetch(MAP_URL,'2')
        client.session.get.assert_not_called()

    def test_total_is_recorded_not_assumed_complete(self):
        with tempfile.TemporaryDirectory() as directory:
            result = merge_catalog(Path(directory)/'x.json', {'items':[row('1')], 'totalCount':20}, 1, 100)
            self.assertEqual(result['fetches'][0]['reported_total'],20)
            self.assertEqual(result['coverage'],'unverified')

if __name__ == '__main__': unittest.main()

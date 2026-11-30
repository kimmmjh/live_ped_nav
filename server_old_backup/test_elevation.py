import math
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch
from PIL import Image
from server.elevation import TerrainTiles, ZOOM, route_profile, attach_profiles
from server.routing import cumulative


class ElevationTests(unittest.TestCase):
    def test_grade_reverses_and_preserves_bends(self):
        coords = [[127,37.5],[127.001,37.5],[127.001,37.501]]
        class Plane:
            def elevation(self, lon, lat, deadline):
                return (lon - 127) * 10000 + (lat - 37.5) * 20000
        forward = route_profile(coords, Plane(), math.inf)
        reverse = route_profile(list(reversed(coords)), Plane(), math.inf)
        self.assertAlmostEqual(forward['ascent_m'], 30)
        self.assertEqual(forward['descent_m'], 0)
        self.assertEqual(reverse['ascent_m'], 0)
        self.assertEqual(reverse['descent_m'], 30)
        self.assertTrue(all(s['grade_percent'] > 0 for s in forward['segments']))
        self.assertTrue(all(s['grade_percent'] < 0 for s in reverse['segments']))
        self.assertTrue(any(coords[1] in s['coordinates'] for s in forward['segments']))
        self.assertEqual(forward['segments'][0]['coordinates'][0], coords[0])
        self.assertEqual(forward['segments'][-1]['coordinates'][-1], coords[-1])
        self.assertAlmostEqual(sum(cumulative(s['coordinates'])[-1] for s in forward['segments']), cumulative(coords)[-1])

    def test_missing_does_not_become_flat(self):
        class Missing:
            def elevation(self, *args):
                raise OSError('offline')
        routes = [{'coordinates':[[127,37.5],[127.001,37.5]]}]
        attach_profiles(routes, Missing())
        self.assertEqual(routes[0]['elevation']['status'], 'unavailable')
        self.assertNotIn('segments', routes[0]['elevation'])

    def test_flat_short_and_sample_cap(self):
        class Flat:
            def elevation(self, *args): return 20
        result = route_profile([[127,37.5],[127.5,37.5]], Flat(), math.inf)
        self.assertEqual(len(result['segments']), 160)
        self.assertTrue(all(s['grade_percent'] == 0 for s in result['segments']))
        self.assertEqual(route_profile([[127,37.5],[127,37.5]], Flat(), math.inf)['status'],'unavailable')

    def test_cached_tile_decode_and_bilinear(self):
        with tempfile.TemporaryDirectory() as directory:
            # lon=0,lat=0 sits on a tile boundary; all four tiles participate.
            tile = 2 ** (ZOOM - 1)
            for x in [tile-1,tile]:
                for y in [tile-1,tile]:
                    Image.new('RGB',(256,256),(128,10,128)).save(Path(directory)/f'{ZOOM}-{x}-{y}.png')
            terrain = TerrainTiles(directory)
            with patch('requests.get', side_effect=AssertionError('Must use cache')):
                self.assertEqual(terrain.elevation(0,0,time.monotonic()+1),10.5)
                self.assertEqual(len(terrain.images),4)
                self.assertEqual(terrain.elevation(0,0,time.monotonic()+1),10.5)

if __name__ == '__main__': unittest.main()

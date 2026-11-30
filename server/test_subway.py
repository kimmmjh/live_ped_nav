from datetime import datetime
import unittest
from server.subway import directions, SEOUL


class SubwayTests(unittest.TestCase):
    def test_age_direction_and_departures(self):
        row = dict(statnNm='강남', subwayId='1002', updnLine='외선', trainLineNm='성수행 - 역삼방면',
                   recptnDt='2026-11-29 10:00:00', barvlDt='90', arvlCd='99')
        stamp = datetime.fromisoformat(row['recptnDt']).replace(tzinfo=SEOUL).timestamp()
        rows = [row, row, dict(row, arvlCd='2', barvlDt='150'), dict(row, statnNm='강남구청'),
                dict(row, updnLine='내선', trainLineNm='성수행 - 교대방면', barvlDt='0')]
        outer, inner = directions(rows, '강남', stamp+20)
        self.assertEqual(outer['arrivals'], [stamp+90])
        self.assertEqual(inner['arrivals'], [])
        self.assertNotEqual(inner['id'], outer['id'])
        self.assertEqual(directions(rows, '강남', stamp+240), [])

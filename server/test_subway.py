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

    def test_time_or_position_in_arrival_message(self):
        row = dict(statnNm='역삼', subwayId='1002', updnLine='외선', trainLineNm='성수행 - 선릉방면',
                   recptnDt='2026-12-01 11:49:07', barvlDt='0', arvlCd='99')
        stamp = datetime.fromisoformat(row['recptnDt']).replace(tzinfo=SEOUL).timestamp()
        group, = directions([dict(row, arvlMsg2='2분 20초 후'), dict(row, arvlMsg2='전역 출발')], '역삼', stamp+5)
        self.assertEqual(group['arrivals'], [stamp+140])
        self.assertEqual(group['message'], '전역 출발')

    def test_hanti_dogok_position_only(self):
        row = dict(statnNm='한티', subwayId='1075', updnLine='하행', trainLineNm='죽전행 - 도곡방면',
                   recptnDt='2026-12-01 11:54:01', barvlDt='0', arvlCd='99',
                   arvlMsg2='[2]번째 전역 (선정릉)', arvlMsg3='선정릉')
        stamp = datetime.fromisoformat(row['recptnDt']).replace(tzinfo=SEOUL).timestamp()
        group, = directions([row], '한티', stamp+70)
        self.assertEqual(group['arrivals'], [])
        self.assertEqual(group['estimated_arrival'], stamp+240)
        self.assertEqual(group['message'], '2개 역 전 · 선정릉')

    def test_station_lookup_names(self):
        from server.subway import station_names
        for title, expected in {
            '대흥': ('대흥(서강대앞)',), '안암': ('안암(고대병원앞)',),
            '남한산성입구(성남법원, 검찰청)': ('남한산성입구(성남법원,검찰청)',),
            '대모산입구': ('대모산입구',), '이수': ('총신대입구(이수)',),
            '서울': ('서울', '서울역'), '올림픽공원': ('올림픽공원', '올림픽공원(한국체대)'),
            '신촌': ('신촌',), '신촌(경의중앙선)': ('신촌(경의중앙선)',),
        }.items():
            with self.subTest(title=title):
                self.assertEqual(station_names(title), expected)

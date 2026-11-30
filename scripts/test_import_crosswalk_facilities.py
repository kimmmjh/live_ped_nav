import contextlib
import io
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch
import zipfile
from xml.sax.saxutils import escape

from scripts.build_walk_network import build
from scripts.import_crosswalk_facilities import import_facilities, read_facilities, road_candidates
from server.routing import WalkingGraph
from pyproj import Transformer


class FacilityImportTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(); self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name); self.db = self.root/'walk.db'; self.source = self.root/'facilities.xlsx'
        self.a, self.b = [126.94,37.57], [126.941,37.57]
        geo = {'features':[{'properties':{'lnkg_id':1,'bgng_lnkg_id':1,'end_lnkg_id':2,'lnkg_len':88,'crswk':0},
                            'geometry':{'type':'LineString','coordinates':[self.a,self.b]}}]}
        (self.root/'roads.json').write_text(json.dumps(geo))
        with contextlib.redirect_stdout(io.StringIO()): build(self.root/'roads.json',self.db)
        x,y=Transformer.from_crs(4326,5186,always_xy=True).transform(126.9405,37.57)
        headers=['자치구','횡단보도관리번호','교차로관리번호','횡단보도종류','보행등유무','교차로명','X좌표','Y좌표']
        rows=[headers,['서대문구','facility-1','98','일단','유','Test',str(x),str(y)],
              ['서대문구','bad','98','일단','무','Test','','0']]
        xml='<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
        for i,row in enumerate(rows,1):
            xml+=f'<row r="{i}">'+''.join(f'<c r="{chr(65+j)}{i}" t="inlineStr"><is><t>{escape(v)}</t></is></c>' for j,v in enumerate(row))+'</row>'
        xml+='</sheetData></worksheet>'
        with zipfile.ZipFile(self.source,'w') as z:
            z.writestr('xl/workbook.xml','<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Facilities" r:id="rId1"/></sheets></workbook>')
            z.writestr('xl/_rels/workbook.xml.rels','<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')
            z.writestr('xl/worksheets/sheet1.xml',xml)

    def test_conversion_quarantine_and_original_flags(self):
        self.assertEqual(len(list(read_facilities(self.source))),2)
        result=import_facilities(self.source,self.db)
        self.assertEqual(result['valid'],1); self.assertEqual(result['invalid_coordinate'],1)
        with sqlite3.connect(self.db) as db:
            lon,lat=db.execute("SELECT longitude,latitude FROM crosswalk_facilities WHERE id='facility-1'").fetchone()
            self.assertAlmostEqual(lon,126.9405,places=7); self.assertAlmostEqual(lat,37.57,places=7)
            self.assertEqual(db.execute('SELECT crswk FROM roads').fetchone()[0],0)
            self.assertEqual(db.execute('SELECT status FROM crosswalk_road_candidates').fetchone()[0],'unverified')
            self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(),[])
        # Re-import is idempotent.
        self.assertEqual(import_facilities(self.source,self.db),result)

    def test_partial_route_and_reverse(self):
        import_facilities(self.source,self.db); graph=WalkingGraph(self.db)
        whole=graph.route(self.a,self.b)['crosswalk_candidates']
        self.assertEqual(len(whole),1); self.assertEqual(whole[0]['tgis_intersection_id'],'98')
        self.assertEqual(whole[0]['signal_facility_count'],1)
        self.assertEqual(graph.route(self.a,[126.9402,37.57])['crosswalk_candidates'],[])
        reverse=graph.route(self.b,self.a)['crosswalk_candidates']
        self.assertEqual(reverse[0]['id'],whole[0]['id'])
        self.assertAlmostEqual(reverse[0]['along_m'],whole[0]['along_m'],places=4)

    def test_nearest_three_candidates_within_five_meters(self):
        # Keep only the nearest three, and exclude all edges beyond 5m.
        features = []
        for identity, offset in enumerate([0, 4.78, 4.9, 5.1, 8, 11], 1):
            coords = [[p[0], p[1] + offset / 111320] for p in [self.a, self.b]]
            features.append({'properties': {'lnkg_id': identity, 'bgng_lnkg_id': identity*2,
                'end_lnkg_id': identity*2+1, 'lnkg_len': 88, 'crswk': 0},
                'geometry': {'type': 'LineString', 'coordinates': coords}})
        (self.root/'roads.json').write_text(json.dumps({'features': features}))
        with contextlib.redirect_stdout(io.StringIO()): build(self.root/'roads.json', self.db)
        with sqlite3.connect(self.db) as db:
            candidates = road_candidates(db, 126.9405, 37.57)
            self.assertEqual([item[1] for item in candidates], [1,2,3])
        result = import_facilities(self.source, self.db)
        self.assertEqual(result['candidate_links'], 3)
        with sqlite3.connect(self.db) as db:
            metadata = dict(db.execute('SELECT key,value FROM crosswalk_import_metadata'))
            self.assertEqual(metadata['candidate_radius_m'], '5.0')
            self.assertEqual(metadata['max_candidates'], '3')
            self.assertEqual(db.execute('SELECT MAX(rank) FROM crosswalk_road_candidates').fetchone()[0], 3)
            self.assertLessEqual(db.execute('SELECT MAX(distance_m) FROM crosswalk_road_candidates').fetchone()[0], 5)

    def test_offset_facility_requires_interior_and_both_marked_nodes(self):
        with sqlite3.connect(self.db) as db:
            db.execute('UPDATE roads SET lnkg_len=49')
            offset_lat = self.a[1] + 8 / 111320
            self.assertEqual(road_candidates(db, 126.9405, offset_lat, {1}), [])
            self.assertEqual(road_candidates(db, self.a[0], offset_lat, {1, 2}), [])
            match, = road_candidates(db, 126.9405, offset_lat, {1, 2})
            self.assertEqual((match[1], match[4]), (1, 'crossing_edge'))

    def test_failure_leaves_database_untouched(self):
        before=self.db.read_bytes()
        with patch('scripts.import_crosswalk_facilities.road_candidates',side_effect=ValueError('failure')):
            with self.assertRaises(ValueError): import_facilities(self.source,self.db)
        self.assertEqual(self.db.read_bytes(),before)

if __name__=='__main__': unittest.main()

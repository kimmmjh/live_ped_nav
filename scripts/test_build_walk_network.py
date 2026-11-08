import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from scripts.build_walk_network import build


class BuildTests(unittest.TestCase):
    def test_original_ids_attributes_and_rebuild_validation(self):
        feature = {'type': 'Feature', 'properties': {
            'lnkg_id': 22489, 'bgng_lnkg_id': 167355, 'end_lnkg_id': 201566,
            'lnkg_len': 12.5, 'crswk': '1'}, 'geometry': {
            'type': 'LineString', 'coordinates': [[126.94, 37.57], [126.941, 37.571]]}}
        with tempfile.TemporaryDirectory() as directory:
            source, dest = Path(directory) / 'source.json', Path(directory) / 'roads.db'
            source.write_text(json.dumps({'features': [feature]}))
            build(source, dest)
            with sqlite3.connect(dest) as db:
                self.assertEqual(db.execute('SELECT id, bgng_lnkg_id, end_lnkg_id, lnkg_len, crswk FROM roads').fetchall(),
                                 [(22489, 167355, 201566, 12.5, 1)])
                self.assertEqual(db.execute('SELECT DISTINCT road_id FROM road_cells').fetchall(), [(22489,)])
                self.assertEqual(db.execute('PRAGMA foreign_key_check').fetchall(), [])
            original = dest.read_bytes()
            source.write_text(json.dumps({'features': [feature, feature]}))
            with self.assertRaises(ValueError):
                build(source, dest)
            self.assertEqual(dest.read_bytes(), original)
            feature['properties']['lnkg_id'] = None
            source.write_text(json.dumps({'features': [feature]}))
            with self.assertRaises(ValueError):
                build(source, dest)
            self.assertEqual(dest.read_bytes(), original)

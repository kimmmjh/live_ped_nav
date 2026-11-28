"""Add T-GIS facility points and UNVERIFIED road candidates to a walking database.

Run from repository root:
  demos/.venv/bin/python -m scripts.import_crosswalk_facilities --source <xlsx>
Original roads, crswk flags and graph connectivity are never changed.
"""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import posixpath
import sqlite3
import tempfile
import xml.etree.ElementTree as ET
import zipfile

from pyproj import Transformer
from server.routing import DEFAULT_DB, X_SCALE, Y_SCALE, project

NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
FIELDS = ['자치구', '횡단보도관리번호', '교차로관리번호', '횡단보도종류', '보행등유무', '교차로명', 'X좌표', 'Y좌표']
RADIUS = 5.0
MAX_CANDIDATES = 3
EDGE_RADIUS = 10.0
DEFAULT_NETWORK = DEFAULT_DB.parents[2] / "data/ped_network_seoul.geojson"
CRS_REFERENCE = 'https://data.seoul.go.kr/dataList/OA-15554/S/1/datasetView.do'


def read_facilities(path):
    with zipfile.ZipFile(path) as archive:
        strings = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            strings = [''.join(si.itertext()) for si in ET.fromstring(archive.read('xl/sharedStrings.xml')).findall('m:si', NS)]
        workbook = ET.fromstring(archive.read('xl/workbook.xml'))
        rels = {r.get('Id'): r.get('Target') for r in ET.fromstring(archive.read('xl/_rels/workbook.xml.rels'))}
        for sheet in workbook.findall('m:sheets/m:sheet', NS):
            identity = sheet.get('{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id')
            target = rels[identity]
            name = target.lstrip('/') if target.startswith('/') else posixpath.normpath('xl/' + target)
            headers = None
            for row in ET.fromstring(archive.read(name)).findall('m:sheetData/m:row', NS):
                values = {}
                for cell in row.findall('m:c', NS):
                    column = ''.join(c for c in cell.get('r') if c.isalpha())
                    value = cell.findtext('m:v', '', NS)
                    if cell.get('t') == 's': value = strings[int(value)]
                    elif cell.get('t') == 'inlineStr': value = ''.join(cell.find('m:is', NS).itertext())
                    values[column] = value.strip()
                if headers is None:
                    if all(field in values.values() for field in FIELDS): headers = values
                    continue
                result = {header: values.get(column, '') for column, header in headers.items()}
                if result.get('횡단보도관리번호'):
                    yield int(row.get('r')), result
            if headers is not None: return
        raise ValueError('Required facility columns not found')


def crossing_nodes(network):
    features = json.loads(network.read_bytes())['features']
    return {f['properties']['node_id'] for f in features
            if f['geometry']['type'] == 'Point' and str(f['properties'].get('crswk')) == '1'}


def road_candidates(db, lon, lat, nodes=frozenset()):
    dx, dy = EDGE_RADIUS / X_SCALE, EDGE_RADIUS / Y_SCALE
    west, east, south, north = lon-dx, lon+dx, lat-dy, lat+dy
    cells = [f'{x}:{y}' for x in range(math.floor(west/.002), math.floor(east/.002)+1)
             for y in range(math.floor(south/.002), math.floor(north/.002)+1)]
    rows = db.execute(f'''SELECT id, coordinates, crswk, bgng_lnkg_id, end_lnkg_id, lnkg_len FROM roads WHERE id IN (
        SELECT road_id FROM road_cells WHERE cell_id IN ({','.join('?' for _ in cells)}))
        AND east>=? AND west<=? AND north>=? AND south<=?''', [*cells, west, east, south, north])
    result = []
    supported = []
    for identity, raw, tagged, start, end, length in rows:
        gap, fraction, point = project([lon, lat], json.loads(raw))
        if gap <= RADIUS:
            result.append((gap, identity, fraction, point, 'unverified'))
        # Two marked nodes can also bound a sidewalk. Require a nearby facility
        # across the interior of a crossing-sized link, away from either corner.
        if (tagged or (start != end and start in nodes and end in nodes)) and (
                4 <= length <= 80 and 0.15 <= fraction <= 0.85 and gap <= EDGE_RADIUS):
            supported.append((gap, identity, fraction, point, 'crossing_edge'))
    supported.sort()
    if supported and (len(supported) == 1 or supported[1][0] - supported[0][0] >= 2):
        if not result or supported[0][0] <= min(result)[0] + 2:
            return supported[:1]
    return sorted(result)[:MAX_CANDIDATES]


def import_facilities(source, database, nodes=frozenset()):
    transformer = Transformer.from_crs('EPSG:5186', 'EPSG:4326', always_xy=True)
    counts = Counter()
    fd = tempfile.NamedTemporaryFile(prefix='crosswalk-import-', suffix='.db', dir=database.parent, delete=False)
    temporary = Path(fd.name); fd.close()
    try:
        with sqlite3.connect(database.resolve().as_uri()+'?mode=ro', uri=True) as original, sqlite3.connect(temporary) as db:
            original.backup(db)
            before = db.execute('SELECT COUNT(*), SUM(crswk) FROM roads').fetchone()
            db.executescript('''
                PRAGMA foreign_keys=ON;
                DROP TABLE IF EXISTS crosswalk_road_candidates;
                DROP TABLE IF EXISTS crosswalk_facilities;
                DROP TABLE IF EXISTS crosswalk_import_metadata;
                CREATE TABLE crosswalk_facilities (
                    id TEXT PRIMARY KEY, district TEXT NOT NULL, tgis_intersection_id TEXT,
                    intersection_name TEXT, kind TEXT, has_signal INTEGER NOT NULL,
                    source_x TEXT, source_y TEXT, longitude REAL, latitude REAL,
                    coordinate_status TEXT NOT NULL, source_row INTEGER NOT NULL
                );
                CREATE TABLE crosswalk_road_candidates (
                    facility_id TEXT REFERENCES crosswalk_facilities(id), road_id INTEGER REFERENCES roads(id),
                    rank INTEGER NOT NULL, distance_m REAL NOT NULL, fraction REAL NOT NULL,
                    projected_longitude REAL NOT NULL, projected_latitude REAL NOT NULL,
                    status TEXT NOT NULL CHECK(status IN ('unverified','crossing_edge')), PRIMARY KEY(facility_id,road_id)
                );
                CREATE INDEX crosswalk_candidates_by_road ON crosswalk_road_candidates(road_id);
                CREATE TABLE crosswalk_import_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            ''')
            for row_number, row in read_facilities(source):
                counts['source_rows'] += 1
                identity = row['횡단보도관리번호']; lon = lat = None; status = 'invalid_coordinate'
                try:
                    x, y = float(row['X좌표']), float(row['Y좌표'])
                    if not all(math.isfinite(v) and v != 0 for v in (x,y)): raise ValueError()
                    lon, lat = transformer.transform(x,y,errcheck=True)
                    if not (126.7 <= lon <= 127.3 and 37.4 <= lat <= 37.75):
                        lon = lat = None
                    else: status = 'valid'
                except (ValueError, OverflowError): pass
                counts[status] += 1
                db.execute('INSERT INTO crosswalk_facilities VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
                           (identity,row['자치구'],row['교차로관리번호'],row['교차로명'],row['횡단보도종류'],
                            int(row['보행등유무']=='유'),row['X좌표'],row['Y좌표'],lon,lat,status,row_number))
                candidates = road_candidates(db,lon,lat,nodes) if status == 'valid' else []
                if candidates: counts['facilities_with_candidates'] += 1
                for rank, (gap,road_id,fraction,point,evidence) in enumerate(candidates,1):
                    db.execute('INSERT INTO crosswalk_road_candidates VALUES (?,?,?,?,?,?,?,?)',
                               (identity,road_id,rank,gap,fraction,*point,evidence))
                    counts['candidate_links'] += 1
            metadata = {'source_file':source.name,'source_sha256':hashlib.sha256(source.read_bytes()).hexdigest(),
                        'source_crs':'EPSG:5186','target_crs':'EPSG:4326','crs_reference':CRS_REFERENCE,
                        'crs_validation':'Same-name T-Data centers: 8147/8208 within 100m; median 19.3m',
                        'edge_radius_m':str(EDGE_RADIUS),'candidate_radius_m':str(RADIUS),'max_candidates':str(MAX_CANDIDATES),
                        'note':'Points only; no crossing extent or signal direction. T-GIS IDs are NOT T-Data IDs.',
                        'counts':json.dumps(counts)}
            db.executemany('INSERT INTO crosswalk_import_metadata VALUES (?,?)',metadata.items())
            assert before == db.execute('SELECT COUNT(*),SUM(crswk) FROM roads').fetchone()
            assert not db.execute('PRAGMA foreign_key_check').fetchall()
            assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
            db.commit()
        temporary.replace(database)
    finally:
        temporary.unlink(missing_ok=True)
    return dict(counts)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source',type=Path,required=True)
    parser.add_argument('--database',type=Path,default=DEFAULT_DB)
    parser.add_argument('--network', type=Path, default=DEFAULT_NETWORK, help='Original walking GeoJSON with NODE flags')
    args=parser.parse_args()
    print(json.dumps(import_facilities(args.source,args.database,crossing_nodes(args.network)),ensure_ascii=False,indent=2))

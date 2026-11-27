"""Add the Seoul OA-21210 and OA-21213 JSON exports to a copy of the walking DB."""

import argparse
from collections import Counter, defaultdict
from contextlib import closing
import json
import math
from pathlib import Path
import sqlite3
import tempfile

from build_walk_network import CELL_SIZE


def points(wkt, kind):
    prefix = f'{kind}('
    if not wkt.startswith(prefix) or not wkt.endswith(')'):
        raise ValueError(f'Expected {kind} geometry')
    coordinates = [tuple(map(float, pair.split())) for pair in wkt[len(prefix):-1].split(',')]
    if any(len(p) != 2 or not (124 <= p[0] <= 132 and 33 <= p[1] <= 40) for p in coordinates):
        raise ValueError('Invalid WGS84 geometry')
    return coordinates


def agrees(a, b):
    return math.hypot((a[0] - b[0]) * 88_300, (a[1] - b[1]) * 111_320) <= 1


def import_links(db, exports):
    db.execute('PRAGMA foreign_keys=ON')
    db.execute("""CREATE TABLE IF NOT EXISTS grade_separated_roads (
        road_id INTEGER PRIMARY KEY REFERENCES roads(id),
        kind TEXT NOT NULL CHECK (kind IN ('footbridge', 'subway_underpass'))
    )""")
    db.execute('DELETE FROM road_cells WHERE road_id IN (SELECT road_id FROM grade_separated_roads)')
    old_ids = db.execute('SELECT road_id FROM grade_separated_roads').fetchall()
    db.execute('DELETE FROM grade_separated_roads')
    db.executemany('DELETE FROM roads WHERE id=?', old_ids)

    existing = set()
    anchors = {}
    for identity, start, end, raw in db.execute(
            'SELECT id,bgng_lnkg_id,end_lnkg_id,coordinates FROM roads'):
        line = json.loads(raw)
        existing.add(identity)
        anchors.setdefault(start, line[0])
        anchors.setdefault(end, line[-1])

    candidate = {}
    neighbors = defaultdict(set)
    counts = {}
    for kind, path in exports.items():
        data = json.loads(path.read_text(encoding='utf-8-sig'))['DATA']
        nodes = {row['node_id']: points(row['node_wkt'], 'POINT')[0]
                 for row in data if row['node_type'] == 'NODE'}
        counts[kind] = Counter()
        for row in data:
            if row['node_type'] != 'LINK':
                continue
            identity = row['lnkg_id']
            if identity in existing:
                counts[kind]['already_present'] += 1
                continue
            start, end = row['bgng_lnkg_id'], row['end_lnkg_id']
            if start not in nodes or end not in nodes:
                counts[kind]['no_official_endpoint'] += 1
                continue
            line = points(row['lnkg_wkt'], 'LINESTRING')
            length = float(row['lnkg_len'])
            if len(line) < 2 or not math.isfinite(length) or length <= 0:
                raise ValueError(f'Invalid line length for link {identity}')
            endpoints = ((start, line[0]), (end, line[-1]))
            if any(not agrees(nodes[node], p) or (node in anchors and not agrees(anchors[node], p))
                   for node, p in endpoints):
                counts[kind]['endpoint_mismatch'] += 1
                continue
            if identity in candidate:
                if candidate[identity][1:] != (start, end, length, line):
                    raise ValueError(f'Conflicting geometry for link {identity}')
                counts[kind]['shared_with_other_export'] += 1
                continue
            candidate[identity] = (kind, start, end, length, line)
            neighbors[start].add(end)
            neighbors[end].add(start)

    # A path in the supplement must connect to the base graph by an actual shared node.
    reachable = set(anchors) & neighbors.keys()
    frontier = list(reachable)
    for node in frontier:
        for other in neighbors[node] - reachable:
            reachable.add(other)
            frontier.append(other)

    for identity, (kind, start, end, length, line) in sorted(candidate.items()):
        if start not in reachable:
            counts[kind]['disconnected'] += 1
            continue
        west, east = min(p[0] for p in line), max(p[0] for p in line)
        south, north = min(p[1] for p in line), max(p[1] for p in line)
        db.execute('INSERT INTO roads VALUES (?,?,?,?,?,?,?,?,?,?)',
                   (identity, start, end, length, 0, west, east, south, north,
                    json.dumps(line, separators=(',', ':'))))
        db.execute('INSERT INTO grade_separated_roads VALUES (?,?)', (identity, kind))
        db.executemany('INSERT INTO road_cells VALUES (?,?)',
                       ((f'{x}:{y}', identity)
                        for x in range(math.floor(west / CELL_SIZE), math.floor(east / CELL_SIZE) + 1)
                        for y in range(math.floor(south / CELL_SIZE), math.floor(north / CELL_SIZE) + 1)))
        counts[kind]['added'] += 1
    return counts


def build(base, output, exports):
    with tempfile.TemporaryDirectory(dir=output.resolve().parent) as temp:
        staged = Path(temp) / 'walk.db'
        with closing(sqlite3.connect(staged)) as db:
            with closing(sqlite3.connect(base.resolve().as_uri() + '?mode=ro', uri=True)) as source:
                source.backup(db)
            with db:
                result = import_links(db, exports)
            if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                raise ValueError('Walking DB integrity check failed')
        staged.replace(output)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--footbridges', required=True, type=Path)
    parser.add_argument('--underpasses', required=True, type=Path)
    args = parser.parse_args()
    print(json.dumps(build(args.base, args.output, {
        'footbridge': args.footbridges, 'subway_underpass': args.underpasses,
    }), indent=2))

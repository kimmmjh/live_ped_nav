"""Build a copy of the current walking network with the Daehwa supplement."""

import argparse
from contextlib import closing
import json
from pathlib import Path
import sqlite3
import tempfile

if __package__:
    from .build_walk_network import build
else:
    from build_walk_network import build


SOURCE = Path(__file__).parent / 'data/daehwa_walk_links.geojson'


def supplement(base: Path, output: Path, source: Path = SOURCE) -> None:
    base = base.resolve(strict=True)
    output = output.resolve()
    if output.exists():
        raise ValueError('Output file already exists; choose a new destination')
    junctions = json.loads(source.read_text(encoding='utf-8')).get('road_junctions', ())

    with tempfile.TemporaryDirectory(dir=output.parent) as directory:
        additions = Path(directory) / 'daehwa.db'
        staged = Path(directory) / 'combined.db'
        build(source, additions)

        with closing(sqlite3.connect(base.as_uri() + '?mode=ro', uri=True)) as original:
            with closing(sqlite3.connect(staged)) as combined:
                original.backup(combined)

        with closing(sqlite3.connect(staged, uri=True)) as combined, combined:
            combined.execute('PRAGMA foreign_keys = ON')
            combined.execute('ATTACH DATABASE ? AS daehwa', (additions.as_uri() + '?mode=ro',))
            existing_id = combined.execute('''
                SELECT 1 FROM daehwa.roads AS incoming JOIN main.roads AS existing USING (id) LIMIT 1
            ''').fetchone()
            if existing_id is not None:
                raise ValueError('An added road ID already exists')
            # An extension may join an existing node at exactly the same point.
            # A reused ID at another point would connect unrelated roads.
            inconsistent_endpoint = combined.execute('''
                WITH incoming(node_id, point) AS (
                    SELECT bgng_lnkg_id, json_extract(coordinates, '$[0]') FROM daehwa.roads
                    UNION
                    SELECT end_lnkg_id, json_extract(coordinates, '$[#-1]') FROM daehwa.roads
                ), existing(node_id, point) AS (
                    SELECT bgng_lnkg_id, json_extract(coordinates, '$[0]') FROM main.roads
                    WHERE bgng_lnkg_id IN (SELECT node_id FROM incoming)
                    UNION
                    SELECT end_lnkg_id, json_extract(coordinates, '$[#-1]') FROM main.roads
                    WHERE end_lnkg_id IN (SELECT node_id FROM incoming)
                )
                SELECT 1 FROM incoming JOIN existing USING (node_id)
                WHERE incoming.point <> existing.point LIMIT 1
            ''').fetchone()
            if inconsistent_endpoint is not None:
                raise ValueError('An added endpoint ID already exists at a different coordinate')
            combined.execute('''
                INSERT INTO roads (id, bgng_lnkg_id, end_lnkg_id, lnkg_len, crswk, west, east, south, north, coordinates)
                SELECT id, bgng_lnkg_id, end_lnkg_id, lnkg_len, crswk, west, east, south, north, coordinates
                FROM daehwa.roads
            ''')
            combined.execute('''
                INSERT INTO road_cells (cell_id, road_id) SELECT cell_id, road_id FROM daehwa.road_cells
            ''')
            if junctions:
                add_road_junctions(combined, junctions)
            if combined.execute('PRAGMA integrity_check').fetchone() != ('ok',):
                raise ValueError('Combined walking network failed integrity_check')
            if combined.execute('PRAGMA foreign_key_check').fetchone() is not None:
                raise ValueError('Combined walking network contains a dangling reference')

        staged.rename(output)


def add_road_junctions(db, junctions):
    """Connect an incoming endpoint to the same vertex of an existing road."""
    db.execute('''CREATE TABLE IF NOT EXISTS road_junctions (
        road_id INTEGER NOT NULL REFERENCES roads(id),
        vertex_index INTEGER NOT NULL CHECK (vertex_index > 0),
        node_id INTEGER NOT NULL,
        PRIMARY KEY (road_id, vertex_index)
    ) WITHOUT ROWID''')
    for junction in junctions:
        road_id, vertex, node_id = (junction[key] for key in ('road_id', 'vertex_index', 'node_id'))
        if not all(type(number) is int and number > 0 for number in (road_id, vertex, node_id)):
            raise ValueError('An added junction must have positive integer references')
        row = db.execute('SELECT coordinates FROM roads WHERE id = ?', (road_id,)).fetchone()
        points = json.loads(row[0]) if row else ()
        if vertex >= len(points) - 1:
            raise ValueError(f'Junction vertex {vertex} is not inside road {road_id}')
        endpoints = db.execute('''
            SELECT json_extract(coordinates, '$[0]') FROM daehwa.roads WHERE bgng_lnkg_id = ?
            UNION
            SELECT json_extract(coordinates, '$[#-1]') FROM daehwa.roads WHERE end_lnkg_id = ?
        ''', (node_id, node_id)).fetchall()
        if len(endpoints) != 1 or json.loads(endpoints[0][0]) != points[vertex]:
            raise ValueError(f'Junction node {node_id} does not coincide with road {road_id} vertex {vertex}')
        db.execute('INSERT INTO road_junctions VALUES (?, ?, ?)', (road_id, vertex, node_id))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('base', type=Path, help='original walking link database')
    parser.add_argument('output', type=Path, help='new file for the combined database')
    parser.add_argument('--source', type=Path, default=SOURCE, help='additional walking links GeoJSON')
    args = parser.parse_args()
    try:
        supplement(args.base, args.output, args.source)
    except (OSError, ValueError, sqlite3.Error) as error:
        parser.error(str(error))

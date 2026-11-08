"""Build the bundled, road index with original link IDs and attributes using Python's standard library."""

import argparse
import json
import math
from pathlib import Path
import sqlite3


ROOT = Path(__file__).resolve().parents[1]
CELL_SIZE = 0.002  # Must match mobile/src/walkNetwork.ts.


def build(source: Path, destination: Path) -> None:
    data = json.loads(source.read_text(encoding="utf-8"))
    links = [feature for feature in data["features"] if feature["geometry"]["type"] == "LineString"]
    seen = set()
    for feature in links:
        props = feature["properties"]
        identity = props.get("lnkg_id")
        if type(identity) is not int or identity <= 0 or identity in seen:
            raise ValueError(f"Missing, invalid or duplicate lnkg_id: {identity}")
        seen.add(identity)
        for key in ("bgng_lnkg_id", "end_lnkg_id"):
            if type(props.get(key)) is not int or props[key] <= 0:
                raise ValueError(f"Invalid {key} for link {identity}")
        if str(props.get("crswk")) not in ("0", "1"):
            raise ValueError(f"Invalid crswk for link {identity}")
        length = props.get("lnkg_len")
        if type(length) not in (int, float) or not math.isfinite(length) or length < 0:
            raise ValueError(f"Invalid lnkg_len for link {identity}")
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = destination.with_suffix(".tmp.db")
    temporary.unlink(missing_ok=True)
    connection = sqlite3.connect(temporary)
    try:
        connection.executescript("""
            PRAGMA foreign_keys = ON;
            PRAGMA user_version = 2;
            CREATE TABLE roads (
                id INTEGER PRIMARY KEY,
                bgng_lnkg_id INTEGER NOT NULL,
                end_lnkg_id INTEGER NOT NULL,
                lnkg_len REAL NOT NULL CHECK (lnkg_len >= 0),
                crswk INTEGER NOT NULL CHECK (crswk IN (0, 1)),
                west REAL NOT NULL, east REAL NOT NULL,
                south REAL NOT NULL, north REAL NOT NULL,
                coordinates TEXT NOT NULL
            );
            CREATE TABLE road_cells (
                cell_id TEXT NOT NULL,
                road_id INTEGER NOT NULL REFERENCES roads(id),
                PRIMARY KEY (cell_id, road_id)
            ) WITHOUT ROWID;
        """)
        for feature in links:
            geometry = feature["geometry"]
            if geometry["type"] != "LineString":
                continue
            props = feature["properties"]
            road_id = props["lnkg_id"]
            coordinates = geometry["coordinates"]
            west = min(point[0] for point in coordinates)
            east = max(point[0] for point in coordinates)
            south = min(point[1] for point in coordinates)
            north = max(point[1] for point in coordinates)
            connection.execute(
                "INSERT INTO roads VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (road_id, props["bgng_lnkg_id"], props["end_lnkg_id"], props["lnkg_len"],
                 int(props["crswk"]), west, east, south, north,
                 json.dumps(coordinates, separators=(",", ":"))),
            )
            # Index every cell touched by the bounds, including segments whose
            # endpoints are both outside the eventual screen bounds.
            connection.executemany(
                "INSERT INTO road_cells VALUES (?, ?)",
                ((f"{x}:{y}", road_id)
                 for x in range(math.floor(west / CELL_SIZE), math.floor(east / CELL_SIZE) + 1)
                 for y in range(math.floor(south / CELL_SIZE), math.floor(north / CELL_SIZE) + 1)),
            )
        connection.commit()
        connection.execute("VACUUM")
        assert connection.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        road_count = connection.execute("SELECT count(*) FROM roads").fetchone()[0]
        cell_count = connection.execute("SELECT count(*) FROM road_cells").fetchone()[0]
    finally:
        connection.close()
    temporary.replace(destination)
    print(json.dumps({
        "roads": road_count,
        "cell_entries": cell_count,
        "source_bytes": source.stat().st_size,
        "database_bytes": destination.stat().st_size,
        "database": str(destination),
    }, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=ROOT / "data/ped_network_seoul.geojson")
    parser.add_argument("--output", type=Path, default=ROOT / "mobile/assets/walk_network_seoul_v2.db")
    arguments = parser.parse_args()
    build(arguments.source, arguments.output)

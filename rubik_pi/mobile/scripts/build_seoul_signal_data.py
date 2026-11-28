"""Build the administrator app's Seoul signal reference asset from the 2026-11-28 audit."""
import argparse
from collections import defaultdict
from contextlib import closing
import gzip
import json
import math
from pathlib import Path
import sqlite3

from pyproj import Transformer

DIRECTIONS = {"nt", "ne", "et", "se", "st", "sw", "wt", "nw"}
DAYS = {str(day) for day in range(1, 8)}


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def rows(path):
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as source:
        for line in source:
            yield json.loads(line)


def repeated(candidate):
    return (candidate and candidate["usable_live_samples"] > 0
            and candidate["history_hours"] >= 8 and candidate["history_both_states"]
            and candidate["nov22_at_least_8_hours_and_both_states"])


def facilities(path, catalog_ids):
    transformer = Transformer.from_crs(5186, 4326, always_xy=True)
    result, assigned = {}, set()
    for row in rows(path):
        if row["physical_face_alignment"] != "faces_toward_other_end":
            continue
        pair = row["physical_pair"]["components"]
        if len(pair) != 2:
            raise ValueError("Expected two physical faces")
        faces = []
        for face in pair:
            lon, lat = transformer.transform(*face["point_epsg5186"], errcheck=True)
            faces.append([round(lon, 6), round(lat, 6), round(face["bearing"], 1)])
        center = [round(value, 6) for value in row["center_wgs84"]]
        entry = {"center": center, "faces": faces}
        candidate = row["api_candidate"]
        if repeated(candidate):
            group = str(candidate["itst_id"]), candidate["field_prefix"]
            if group in assigned or group[0] not in catalog_ids or group[1] not in DIRECTIONS:
                raise ValueError(f"Ambiguous or invalid signal direction {group}")
            assigned.add(group)
            entry["signal"] = list(group)
        result[row["crosswalk_id"]] = entry
    return result


def local_distance(lon, lat, point):
    return math.hypot((lon - point["longitude"]) * 111320 * math.cos(math.radians(lat)),
                      (lat - point["latitude"]) * 111320)


def official_plans(coverage, source, catalog, route_db):
    weekly = defaultdict(lambda: defaultdict(set))
    dates = defaultdict(set)
    for row in rows(source / "police_plan_seoul_l01_20261128/getPlanCRWDInfo.jsonl.gz"):
        if row["REGION_CD"] == "L01" and row["PLAN_DY"] in DAYS:
            weekly[row["INT_NO"]][row["PLAN_DY"]].add(row["INT_PLAN_NO"])
            dates[row["INT_NO"]].add(row["COLLCT_DTIME"])

    schedules = defaultdict(lambda: defaultdict(set))
    for row in rows(source / "police_plan_seoul_l01_20261128/getPlanCROPInfo.jsonl.gz"):
        if row["REGION_CD"] != "L01":
            continue
        cycle = int(row["INT_OPER_CYCLE_VAL"] or 0)
        if cycle <= 0:
            continue
        hour, minute = int(row["OPER_PLAN_HH"]), int(row["OPER_PLAN_MI"])
        if 0 <= hour < 24 and 0 <= minute < 60:
            phases = tuple(row[f"{ring}_RING_{index}_PHASE_VAL"] for ring in "AB" for index in range(1, 9))
            schedules[row["INT_NO"], row["INT_PLAN_NO"]][hour * 60 + minute].add(
                (cycle, row["INT_OPER_OFFSET_VAL"], phases))

    positions = {row["INT_NO"]: row for row in read_json(source / "police_getCrossRoadInfoList_all.json")
                 if row["REGION_CD"] == "L01"}
    phase_sites = {row["INT_NO"] for row in read_json(source / "police_getCrossRoadInfoDetail_all.json")
                   if row["REGION_CD"] == "L01"}
    route_groups = defaultdict(list)
    with closing(sqlite3.connect(route_db.resolve().as_uri() + "?mode=ro", uri=True)) as db:
        db.row_factory = sqlite3.Row
        for row in db.execute("SELECT tgis_intersection_id, intersection_name, longitude, latitude "
                              "FROM crosswalk_facilities WHERE has_signal=1 AND tgis_intersection_id IS NOT NULL"):
            group = str(row["tgis_intersection_id"])
            if group.isdigit() and row["intersection_name"]:
                route_groups[row["intersection_name"].strip()].append((group, row))

    plans, candidate_aliases = {}, defaultdict(list)
    legacy_aliases = defaultdict(list)
    for site in coverage["four_way_records"]:
        if not (site["has_unambiguous_weekly_timing"] and site["has_direction_configuration"]):
            continue
        police_id, tgis_id = site["police_id"], site["tgis_site"]
        weekdays = weekly[police_id]
        if tgis_id in plans or police_id not in phase_sites or set(weekdays) != DAYS:
            raise ValueError(f"Incomplete or duplicate plan for {police_id}")
        if any(len(values) != 1 for values in weekdays.values()):
            raise ValueError(f"Conflicting weekday plans for {police_id}")
        week = [next(iter(weekdays[str(day)])) for day in range(1, 8)]
        by_plan = {}
        for plan in sorted(set(week)):
            changes = schedules[police_id, plan]
            if not changes or any(len(values) != 1 for values in changes.values()):
                raise ValueError(f"Conflicting time plan {plan} for {police_id}")
            by_plan[plan] = [[minute, next(iter(values))[0]] for minute, values in sorted(changes.items())]

        plans[tgis_id] = {"name": site["tgis_name"], "collected": max(dates[police_id]),
                          "week": week, "schedules": by_plan}
        point = positions[police_id]
        lon, lat = int(point["X_COORD"]) / 10**7, int(point["Y_COORD"]) / 10**7
        matching = [item["id"] for item in catalog
                    if item["name"].strip() == point["INT_NM"].strip() and local_distance(lon, lat, item) <= 35]
        if len(matching) == 1:
            candidate_aliases[matching[0]].append(tgis_id)
        groups = {group for group, crossing in route_groups[site["tgis_name"].strip()]
                  if local_distance(lon, lat, crossing) <= 35}
        if len(groups) == 1:
            legacy_aliases[groups.pop()].append(tgis_id)

    if len(plans) != coverage["four_way_with_weekly_timing_and_direction_configuration"]:
        raise ValueError("Plan counts do not match the audited cohort")
    aliases = {itst_id: matches[0] for itst_id, matches in candidate_aliases.items() if len(matches) == 1}
    legacy = {group: matches[0] for group, matches in legacy_aliases.items() if len(matches) == 1}
    return plans, aliases, legacy


def observation_cycles(data, aliases):
    itst_id = data["tdata_intersection_id"]
    if itst_id != "1716" or itst_id not in aliases:
        raise ValueError("The observed site is not independently matched to its plan")
    samples = []
    for day, record in sorted(data["observed_events"]["dates"].items(), reverse=True):
        for cycle in record["complete_sample_cycles"]:
            events = [[round(item["seconds_after_start"], 3), item["direction"].split("+")]
                      for item in cycle["events"]]
            if [event[1] for event in events] != [["nt", "st"], ["wt"], ["et"], ["nt", "st"]]:
                raise ValueError("Unexpected direction order in the audited observation")
            offsets = [event[0] for event in events]
            start = cycle["start_kst"]
            if (not start.startswith(day) or not start.endswith("+09:00") or offsets[0] != 0
                    or any(a >= b for a, b in zip(offsets, offsets[1:]))):
                raise ValueError("Invalid dated observation timeline")
            samples.append({"startKst": start, "events": events})
    return {aliases[itst_id]: samples}


def main():
    app = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("workspace", type=Path, help="workspace with output/ and tmp/ audit inputs")
    opts = parser.parse_args()
    data = opts.workspace / "output/seoul_signal_citywide_20261128"
    raw = opts.workspace / "tmp/seoul_signal_citywide_20261128"
    catalog = read_json(app / "assets/intersections.json")["locations"]
    crossings = facilities(data / "seoul_crosswalk_distribution.jsonl", {str(point["id"]) for point in catalog})
    coverage = read_json(data / "seoul_police_four_way_plan_coverage.json")
    route_db = app.parents[1] / "mobile/assets/walk_network_seoul_v2.db"
    plans, aliases, legacy = official_plans(coverage, raw, catalog, route_db)
    samples = observation_cycles(read_json(data / "seongsu_plan_and_observed_cycles.json"), aliases)
    output = {"facilities": crossings, "plans": plans, "planSiteByIntersection": aliases,
              "planSiteByLegacyGroup": legacy, "observations": samples}
    (app / "assets/seoulSignalReference.json").write_text(
        json.dumps(output, ensure_ascii=False, separators=(",", ":"), sort_keys=True) + "\n", encoding="utf-8")
    print(f"{len(crossings)} face pairs, {sum('signal' in row for row in crossings.values())} signal bindings, "
          f"{len(plans)} schedules, {len(aliases)} T-Data matches, {len(legacy)} legacy group matches, "
          f"{sum(map(len, samples.values()))} replay cycles.")


if __name__ == "__main__":
    main()


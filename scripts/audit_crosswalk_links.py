"""Build the pedestrian app's reference index from the bundled Seoul survey and walking graph."""

import json
import math
import sqlite3
from collections import Counter, defaultdict
from pathlib import Path

from server.routing import (
    DEFAULT_DB,
    X_SCALE,
    Y_SCALE,
    cumulative,
    distance,
    point_at,
    project,
    slice_line,
)

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "mobile/assets"


def cell(point):
    return tuple(math.floor(v / 0.002) for v in point)


def nearby(index, point):
    x, y = cell(point)
    return (
        p for i in range(x - 1, x + 2) for j in range(y - 1, y + 2) for p in index[i, j]
    )


def matched_span(center, axis, line):
    gap, fraction, _ = project(center, line)
    if gap > 5:
        return None
    a, b = (project(end, line) for end in axis)
    lengths = cumulative(line)
    span = abs(a[1] - b[1]) * lengths[-1]
    extent = distance(*axis)
    if max(a[0], b[0]) > 10 or not 0.7 * extent <= span <= 1.35 * extent:
        return None
    mid = (a[1] + b[1]) * lengths[-1] / 2
    tangent = [
        point_at(line, lengths, max(0, mid - 3)),
        point_at(line, lengths, min(lengths[-1], mid + 3)),
    ]
    if project(center, tangent)[0] > 5:
        return None

    def angle(segment):
        first, last = segment
        return math.atan2(
            (last[1] - first[1]) * Y_SCALE, (last[0] - first[0]) * X_SCALE
        )

    if abs(math.cos(angle(tangent) - angle(axis))) < math.cos(math.radians(35)):
        return None
    return [
        round(fraction, 7),
        round(min(a[1], b[1]), 7),
        round(max(a[1], b[1]), 7),
        round(gap, 3),
    ]


def adjacent_candidates(db, facilities, fallback, axes):
    """Find point-only records just beyond a surveyed crossing on a connected edge."""
    groups = {fid: group for fid, _, _, _, _, group in facilities}
    by_group = defaultdict(list)
    for axis in axes:
        if axis["intersectionId"] and groups[axis["id"]]:
            by_group[groups[axis["id"]]].append(axis)
    roads = {}
    def edge(rid):
        if rid not in roads:
            u, v, coords, tagged = db.execute(
                "SELECT bgng_lnkg_id,end_lnkg_id,coordinates,crswk FROM roads WHERE id=?", (rid,)
            ).fetchone()
            roads[rid] = (u, v, json.loads(coords), tagged)
        return roads[rid]

    aliases = {}
    for fid, _, signal, x, y, group in facilities:
        if not signal or not by_group.get(group) or x is None or y is None:
            continue
        for rid in fallback.get(fid, ()):
            u, v, line, tagged = edge(rid)
            if tagged:  # Preserve an independently tagged crossing.
                continue
            gap, _, point = project([x, y], line)
            if gap > 5:
                continue
            matches = set()
            for axis in by_group[group]:
                for shape in axis["shapes"]:
                    if rid in shape["links"]:
                        continue
                    ends = shape["line"]
                    for joint, vertex in ((u, line[0]), (v, line[-1])):
                        if distance(point, vertex) > 8:
                            continue
                        for endpoint, inside, link in ((ends[0], ends[1], shape["links"][0]),
                                                       (ends[-1], ends[-2], shape["links"][-1])):
                            if joint not in edge(link)[:2] or distance(vertex, endpoint) > 1:
                                continue
                            a = ((inside[0]-endpoint[0])*X_SCALE, (inside[1]-endpoint[1])*Y_SCALE)
                            b = ((point[0]-vertex[0])*X_SCALE, (point[1]-vertex[1])*Y_SCALE)
                            product = math.hypot(*a)*math.hypot(*b)
                            if product and sum(i*j for i,j in zip(a,b))/product <= -math.cos(math.radians(35)):
                                matches.add(axis["id"])
            if len(matches) == 1:
                aliases[f"{fid}:{rid}"] = matches.pop()
    return aliases


def build():
    reference = json.loads(
        (ROOT / "rubik_pi/mobile/assets/seoulSignalReference.json").read_text()
    )["facilities"]
    catalog = json.loads((ASSETS / "intersections.json").read_text())["locations"]
    groups = json.loads((ASSETS / "intersection_signal_matches.json").read_text())[
        "groups"
    ]
    index = defaultdict(list)
    for site in catalog:
        index[cell([site["longitude"], site["latitude"]])].append(site)
    preferred = {frozenset(group["ids"]): group["preferredId"] for group in groups}
    locations = {site["id"]: [site["longitude"], site["latitude"]] for site in catalog}
    ids = locations.keys()
    counts = Counter()
    axes = []
    fallback = {}
    with sqlite3.connect(DEFAULT_DB.as_uri() + "?mode=ro", uri=True) as db:
        candidates = defaultdict(list)
        for fid, rid, status, tagged, fraction, gap in db.execute(
            "SELECT c.facility_id,r.id,c.status,r.crswk,c.fraction,c.distance_m FROM crosswalk_road_candidates c JOIN roads r ON r.id=c.road_id"
        ):
            candidates[fid].append((gap, rid, status, tagged, fraction))
            counts["candidate_links"] += 1
        road_index = defaultdict(list)
        for rid, raw, u, v, west, east, south, north in db.execute(
            "SELECT id,coordinates,bgng_lnkg_id,end_lnkg_id,west,east,south,north FROM roads"
        ):
            for i in range(cell([west, south])[0], cell([east, north])[0] + 1):
                for j in range(cell([west, south])[1], cell([east, north])[1] + 1):
                    road_index[i, j].append((rid, (raw, u, v)))
        facilities = db.execute(
            "SELECT id,intersection_name,has_signal,longitude,latitude,tgis_intersection_id FROM crosswalk_facilities ORDER BY id"
        ).fetchall()
        group_sites = defaultdict(set)
        group_counts = Counter()
        for fid, _, signal, x, y, group in facilities:
            if not group or not signal:
                continue
            group_counts[group] += 1
            record = reference.get(fid, {})
            binding = record.get("signal")
            if (
                binding
                and binding[0] in ids
                and x is not None
                and y is not None
                and distance([x, y], record["center"]) <= 5
            ):
                group_sites[group].add(binding[0])
        for fid, name, signal, x, y, group in facilities:
            counts["facilities"] += 1
            links = sorted(candidates[fid])
            supported = [
                rid
                for gap, rid, status, tagged, fraction in links
                if tagged or status == "crossing_edge"
            ]
            if not supported and links:
                gap, rid, _, _, fraction = links[0]
                if 0.15 <= fraction <= 0.85 and (
                    len(links) == 1 or links[1][0] - gap >= 2
                ):
                    supported = [rid]
            fallback[fid] = supported
            if not signal:
                continue
            counts["signal_facilities"] += 1
            f = reference.get(fid)
            if not f or x is None or y is None:
                continue
            center, axis = f["center"], [face[:2] for face in f["faces"]]
            gap, fraction, _ = project(center, axis)
            if distance(center, [x, y]) > 5 or gap > 5 or not 0 < fraction < 1:
                continue
            site, direction = f.get("signal", (None, None))
            if site not in ids:
                site, direction = None, None
            if not site:
                sites = sorted(
                    (distance(center, [p["longitude"], p["latitude"]]), p["id"])
                    for p in nearby(index, center)
                    if p["name"].strip() == (name or "").strip()
                    and distance(center, [p["longitude"], p["latitude"]]) <= 70
                )
                if (
                    len(sites) == 1
                    or len(sites) > 1
                    and sites[1][0] - sites[0][0] >= 10
                ):
                    site = sites[0][1]
                elif sites:
                    site = preferred.get(frozenset(v for _, v in sites))
            if not site and len(group_sites[group]) == 1:
                sibling_site = next(iter(group_sites[group]))
                if distance(center, locations[sibling_site]) <= 70:
                    site = sibling_site
            # Verify that an existing candidate road actually passes both ends, not just a corner.
            roads = []
            shapes = []
            existing = {r[1] for r in candidates[fid]}
            joints = defaultdict(list)
            for rid, (raw, u, v) in dict(nearby(road_index, center)).items():
                line = json.loads(raw)
                if project(center, line)[0] > 5:
                    continue
                match = matched_span(center, axis, line)
                if match:
                    roads.append([rid, *match])
                    shapes.append((match[3], [rid], slice_line(line, match[1], match[2])))
                    counts["existing_agree" if rid in existing else "new_links"] += 1
                else:
                    for joint, side in ((u, 0), (v, 1)):
                        pt = line[-1] if side else line[0]
                        if distance(pt, center) <= 5:
                            joints[joint].append(
                                (rid, side, line if side else line[::-1])
                            )
            pairs = []
            for branches in joints.values():
                for i, (r1, s1, into) in enumerate(branches):
                    for r2, s2, back in branches[i + 1 :]:
                        if r1 == r2 or distance(into[-1], back[-1]) > 1:
                            continue
                        path = into + back[-2::-1]
                        match = matched_span(center, axis, path)
                        if not match:
                            continue
                        split = cumulative(into)[-1]
                        total = cumulative(path)[-1]
                        lo, hi = match[1] * total, match[2] * total
                        if not lo + 1 <= split <= hi - 1:
                            continue
                        f1 = lo / split
                        f2 = (hi - split) / (total - split)
                        shapes.append((match[3], [r1,r2], slice_line(path, match[1], match[2])))
                        pairs.append(
                            [
                                r1,
                                s1,
                                round(f1 if s1 else 1 - f1, 7),
                                r2,
                                s2,
                                round(1 - f2 if s2 else f2, 7),
                            ]
                        )
            counts["joined_link_pairs"] += len(pairs)
            del fallback[fid]
            axes.append(
                dict(
                    id=fid,
                    intersectionId=site,
                    center=center,
                    axis=axis,
                    direction=direction,
                    single=group_counts[group] == 1,
                    shapes=[{"links":links,"line":[[round(x,9),round(y,9)] for x,y in line]}
                            for _,links,line in sorted(shapes)],
                    roads=sorted(roads),
                    pairs=sorted(pairs),
                )
            )
            counts["with_axis"] += 1
            counts["with_site"] += site is not None
            counts["with_direction"] += direction is not None
            counts["axis_links_checked"] += len(candidates[fid])
            counts["axis_links_agree"] += len(roads)
        adjacent = adjacent_candidates(db, facilities, fallback, axes)
    output = ASSETS / "crosswalk_axes.json"
    output.write_text(
        '{"fallback":'
        + json.dumps(fallback, separators=(",", ":"))
        + ',\n"adjacent":' + json.dumps(adjacent, separators=(",", ":"))
        + ',\n"axes":[\n'
        + ",\n".join(json.dumps(v, separators=(",", ":")) for v in axes)
        + "\n]}\n"
    )
    print(
        dict(counts),
        "adjacent candidate links:", len(adjacent),
        "catalog:",
        len(catalog),
        "sites with axes:",
        len({f["intersectionId"] for f in axes} - {None}),
        "fallback links:",
        sum(map(len, fallback.values())),
    )


if __name__ == "__main__":
    build()

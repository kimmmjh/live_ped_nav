import type { SQLiteDatabase } from 'expo-sqlite';

// Matches each capture location to the nearest sidewalk link on the right of the walking direction.
// Pure geometry lives here so it can be tested without a device; see scripts/test_walkway_match.mjs.

type LatLng = { latitude: number; longitude: number };
type Fix = LatLng & { timestamp_ms: number; speed_mps?: number | null; heading_deg?: number | null };
export type MatchInput = { id: string; location: Fix | null };
export type Road = { id: number; coordinates: [number, number][] };
export type HeadingSource = 'gps' | 'track';
export type Heading = { degrees: number; source: HeadingSource };
export type WalkwayMatch =
  | { status: 'matched'; heading: Heading; roadId: number; distanceM: number; snapped: LatLng; line: LatLng[] }
  | { status: 'none'; heading: Heading }
  | { status: 'no_heading' };

export const searchRadiusM = 30;
// A walkway counts as "on the right" within ±60° of the right-hand direction.
const wedgeTan = Math.tan(Math.PI / 3);
// GPS course is unreliable while standing; below this speed the course comes from neighboring captures.
const minGpsSpeedMps = 0.7;
const minTrackStepM = 4;
const maxTrackGapMs = 30_000;
const cellSize = 0.002; // Must match walkNetwork.ts and scripts/build_walk_network.py.
const metersPerDegree = 111_320;

function toLocal(origin: LatLng, latitude: number, longitude: number) {
  return {
    x: (longitude - origin.longitude) * metersPerDegree * Math.cos(origin.latitude * Math.PI / 180),
    y: (latitude - origin.latitude) * metersPerDegree,
  };
}

function fromLocal(origin: LatLng, x: number, y: number): LatLng {
  return {
    latitude: origin.latitude + y / metersPerDegree,
    longitude: origin.longitude + x / (metersPerDegree * Math.cos(origin.latitude * Math.PI / 180)),
  };
}

function distance(a: LatLng, b: LatLng) {
  const { x, y } = toLocal(a, b.latitude, b.longitude);
  return Math.hypot(x, y);
}

/** Ground distance in meters between two nearby points. */
export function metersBetween(a: LatLng, b: LatLng) {
  return distance(a, b);
}

function bearing(from: LatLng, to: LatLng) {
  const { x, y } = toLocal(from, to.latitude, to.longitude);
  return (Math.atan2(x, y) * 180 / Math.PI + 360) % 360;
}

/** Walking direction per record: GPS course while moving, otherwise the bearing between nearby captures. */
export function walkingHeadings(records: MatchInput[]): (Heading | null)[] {
  return records.map((record, index) => {
    const here = record.location;
    if (!here) return null;
    if (typeof here.heading_deg === 'number' && (here.speed_mps ?? 0) >= minGpsSpeedMps) {
      return { degrees: here.heading_deg % 360, source: 'gps' };
    }
    const neighbor = (step: number) => {
      for (let i = index + step; i >= 0 && i < records.length; i += step) {
        const fix = records[i].location;
        if (!fix) continue;
        if (Math.abs(fix.timestamp_ms - here.timestamp_ms) > maxTrackGapMs) return null;
        if (distance(here, fix) >= minTrackStepM) return fix;
      }
      return null;
    };
    const before = neighbor(-1);
    const after = neighbor(1);
    if (!before && !after) return null;
    return { degrees: bearing(before ?? here, after ?? here), source: 'track' };
  });
}

type Point = { x: number; y: number };

// Keeps the part of segment a→b where n·p >= 0 (a half-plane through the origin).
function clip(a: Point, b: Point, nx: number, ny: number): [Point, Point] | null {
  const sa = a.x * nx + a.y * ny;
  const sb = b.x * nx + b.y * ny;
  if (sa < 0 && sb < 0) return null;
  if (sa >= 0 && sb >= 0) return [a, b];
  const t = sa / (sa - sb);
  const cut = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  return sa >= 0 ? [a, cut] : [cut, b];
}

function closestToOrigin(a: Point, b: Point): Point {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length === 0 ? 0 : Math.min(1, Math.max(0, -(a.x * dx + a.y * dy) / length));
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** Nearest point of any road inside the right-hand wedge of the heading, within searchRadiusM. */
export function matchRightWalkway(origin: LatLng, heading: Heading, roads: Road[]): WalkwayMatch {
  const h = heading.degrees * Math.PI / 180;
  const forward = { x: Math.sin(h), y: Math.cos(h) };
  const right = { x: Math.cos(h), y: -Math.sin(h) };
  // Wedge: side*tan60 - along >= 0 and side*tan60 + along >= 0.
  const n1 = { x: right.x * wedgeTan - forward.x, y: right.y * wedgeTan - forward.y };
  const n2 = { x: right.x * wedgeTan + forward.x, y: right.y * wedgeTan + forward.y };
  let best: { road: Road; distanceM: number; point: Point } | null = null;
  for (const road of roads) {
    const points = road.coordinates.map(([longitude, latitude]) => toLocal(origin, latitude, longitude));
    for (let i = 1; i < points.length; i++) {
      const first = clip(points[i - 1], points[i], n1.x, n1.y);
      const part = first && clip(first[0], first[1], n2.x, n2.y);
      if (!part) continue;
      const point = closestToOrigin(part[0], part[1]);
      const distanceM = Math.hypot(point.x, point.y);
      if (distanceM <= searchRadiusM && (!best || distanceM < best.distanceM)) best = { road, distanceM, point };
    }
  }
  if (!best) return { status: 'none', heading };
  return {
    status: 'matched', heading, roadId: best.road.id, distanceM: best.distanceM,
    snapped: fromLocal(origin, best.point.x, best.point.y),
    line: best.road.coordinates.map(([longitude, latitude]) => ({ latitude, longitude })),
  };
}

function searchCells(location: LatLng) {
  const dLat = searchRadiusM / metersPerDegree;
  const dLon = searchRadiusM / (metersPerDegree * Math.cos(location.latitude * Math.PI / 180));
  const cells: string[] = [];
  for (let x = Math.floor((location.longitude - dLon) / cellSize); x <= Math.floor((location.longitude + dLon) / cellSize); x++) {
    for (let y = Math.floor((location.latitude - dLat) / cellSize); y <= Math.floor((location.latitude + dLat) / cellSize); y++) {
      cells.push(`${x}:${y}`);
    }
  }
  return cells;
}

/** Loads sidewalk links (crosswalks excluded) near the records and matches each one. */
export async function matchSessionWalkways(db: Pick<SQLiteDatabase, 'getAllAsync'>, records: MatchInput[]) {
  const headings = walkingHeadings(records);
  const cellsByRecord = records.map(record => record.location ? searchCells(record.location) : []);
  const allCells = [...new Set(cellsByRecord.flat())];
  const roadsByCell = new Map<string, Road[]>();
  const roads = new Map<number, Road>();
  for (let start = 0; start < allCells.length; start += 400) {
    const batch = allCells.slice(start, start + 400);
    const rows = await db.getAllAsync<{ cell_id: string; id: number; coordinates: string }>(
      `SELECT c.cell_id, r.id, r.coordinates FROM road_cells c JOIN roads r ON r.id = c.road_id
       WHERE c.cell_id IN (${batch.map(() => '?').join(',')}) AND r.crswk = 0`,
      batch,
    );
    for (const row of rows) {
      let road = roads.get(row.id);
      if (!road) {
        road = { id: row.id, coordinates: JSON.parse(row.coordinates) };
        roads.set(row.id, road);
      }
      const list = roadsByCell.get(row.cell_id);
      if (list) list.push(road);
      else roadsByCell.set(row.cell_id, [road]);
    }
  }
  const matches = new Map<string, WalkwayMatch>();
  records.forEach((record, index) => {
    const heading = headings[index];
    if (!record.location) return;
    if (!heading) {
      matches.set(record.id, { status: 'no_heading' });
      return;
    }
    const nearby = [...new Set(cellsByRecord[index].flatMap(cell => roadsByCell.get(cell) ?? []))];
    matches.set(record.id, matchRightWalkway(record.location, heading, nearby));
  });
  return matches;
}

const compass = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];

export function headingText(heading: Heading) {
  const name = compass[Math.round(heading.degrees / 45) % 8];
  return `${name} ${Math.round(heading.degrees)}° · ${heading.source === 'gps' ? 'GPS 진행 방향' : '앞뒤 촬영 위치로 추정'}`;
}

export function walkwayShortText(match: WalkwayMatch | undefined) {
  if (!match) return null;
  if (match.status === 'no_heading') return '진행 방향 모름';
  if (match.status === 'none') return `보도 없음(${searchRadiusM}m 내)`;
  return `보도 ${match.distanceM.toFixed(1)}m`;
}

/** A point ahead of the capture location, for drawing the walking direction. */
export function aheadOf(origin: LatLng, heading: Heading, meters: number): LatLng {
  const h = heading.degrees * Math.PI / 180;
  return fromLocal(origin, Math.sin(h) * meters, Math.cos(h) * meters);
}

export type Verdict = 'passable' | 'blocked' | 'hold';
// A link is updated only from a session that judged it at least this many times.
export const minLinkJudgments = 2;
export type LinkUpdate = {
  roadId: number;
  line: LatLng[];
  /** Every capture matched to the link, judged or not, in capture order. */
  recordIds: string[];
  counts: Record<Verdict, number>;
  /** Captures with a model verdict. */
  total: number;
  /** Verdict held by more than half of the judgments; null below minLinkJudgments or without a majority. */
  majority: Verdict | null;
};

/** Per-link session result: the strict-majority verdict over at least two judgments. */
export function aggregateLinkUpdates(
  records: { id: string; decision: { verdict: Verdict } | null }[], matches: Map<string, WalkwayMatch>,
): LinkUpdate[] {
  const links = new Map<number, LinkUpdate>();
  for (const record of records) {
    const match = matches.get(record.id);
    if (match?.status !== 'matched') continue;
    let link = links.get(match.roadId);
    if (!link) {
      link = { roadId: match.roadId, line: match.line, recordIds: [], counts: { passable: 0, blocked: 0, hold: 0 }, total: 0, majority: null };
      links.set(match.roadId, link);
    }
    link.recordIds.push(record.id);
    if (record.decision) {
      link.counts[record.decision.verdict]++;
      link.total++;
    }
  }
  for (const link of links.values()) {
    if (link.total < minLinkJudgments) continue;
    link.majority = (Object.keys(link.counts) as Verdict[]).find(verdict => link.counts[verdict] * 2 > link.total) ?? null;
  }
  return [...links.values()];
}

/** The map change a link update makes: hold keeps the existing state, like a missing majority. */
export function linkChange(link: LinkUpdate): 'passable' | 'blocked' | null {
  return link.majority === 'passable' || link.majority === 'blocked' ? link.majority : null;
}

export function linkUpdateText(link: LinkUpdate) {
  if (link.total < minLinkJudgments) return `반영 안 함 · 판정 ${link.total}회`;
  if (link.majority === 'passable') return '원활로 갱신';
  if (link.majority === 'blocked') return '불가로 갱신';
  if (link.majority === 'hold') return '기존 상태 유지 · 보류 과반';
  return '반영 안 함 · 과반 없음';
}

export function linkCountsText(link: LinkUpdate) {
  const { passable, blocked, hold } = link.counts;
  return `원활 ${passable} · 불가 ${blocked} · 보류 ${hold} · 판정 ${link.total}회`;
}

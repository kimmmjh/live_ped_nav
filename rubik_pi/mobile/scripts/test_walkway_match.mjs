// node scripts/test_walkway_match.mjs  (run from rubik_pi/mobile)
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import ts from '../node_modules/typescript/lib/typescript.js';

const source = readFileSync(new URL('../src/walkwayMatch.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { walkingHeadings, matchRightWalkway, matchSessionWalkways, aheadOf } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const origin = { latitude: 37.57, longitude: 126.94 };
const north = { degrees: 0, source: 'gps' };
const east = { degrees: 90, source: 'gps' };
const meters = (dx, dy) => [origin.longitude + dx / (111320 * Math.cos(origin.latitude * Math.PI / 180)), origin.latitude + dy / 111320];
const road = (id, ...points) => ({ id, coordinates: points.map(([dx, dy]) => meters(dx, dy)) });

// Walking north: a walkway 5 m east (right) wins over a closer one 2 m west (left).
const left = road(1, [-2, -20], [-2, 20]);
const right = road(2, [5, -20], [5, 20]);
let match = matchRightWalkway(origin, north, [left, right]);
assert.equal(match.status, 'matched');
assert.equal(match.roadId, 2);
assert.ok(Math.abs(match.distanceM - 5) < 0.01);
// Walking south flips the sides.
match = matchRightWalkway(origin, { degrees: 180, source: 'gps' }, [left, right]);
assert.equal(match.roadId, 1);
assert.ok(Math.abs(match.distanceM - 2) < 0.01);
// Walking east, right is south.
match = matchRightWalkway(origin, east, [road(3, [-20, -7], [20, -7]), road(4, [-20, 3], [20, 3])]);
assert.equal(match.roadId, 3);
// A cross street straight ahead is outside the ±60° wedge even if it is closer.
match = matchRightWalkway(origin, north, [road(5, [-20, 4], [20, 4]), road(6, [9, -20], [9, 20])]);
assert.ok(match.roadId === 6 || match.distanceM >= 4 / Math.sin(Math.PI / 3) - 0.01);
// The ahead-crossing road only counts where it enters the wedge: at 60° from right the point is (4/√3, 4) ≈ 4.62 m.
match = matchRightWalkway(origin, north, [road(5, [-20, 4], [20, 4])]);
assert.equal(match.roadId, 5);
assert.ok(Math.abs(match.distanceM - Math.hypot(4 / Math.sqrt(3), 4)) < 0.01);
// Nothing on the right within 30 m.
assert.equal(matchRightWalkway(origin, north, [left, road(7, [40, -20], [40, 20])]).status, 'none');

// Headings: GPS course when moving, bearing between neighbors otherwise.
const fix = (dx, dy, t, extra = {}) => { const [longitude, latitude] = meters(dx, dy); return { latitude, longitude, timestamp_ms: t, ...extra }; };
const records = [
  { id: 'a', location: fix(0, 0, 0) },
  { id: 'b', location: fix(0, 1, 1000) },
  { id: 'c', location: fix(0, 10, 2000) },
  { id: 'd', location: fix(0, 10, 3000, { speed_mps: 1.4, heading_deg: 270 }) },
  { id: 'e', location: null },
  { id: 'f', location: fix(50, 50, 100_000) },
];
const headings = walkingHeadings(records);
assert.ok(Math.abs(headings[0].degrees) < 0.5 && headings[0].source === 'track');
assert.ok(Math.abs(headings[1].degrees) < 0.5);
assert.equal(headings[3].source, 'gps');
assert.equal(headings[3].degrees, 270);
assert.equal(headings[4], null);
assert.equal(headings[5], null, 'An isolated capture has no walking direction');
const ahead = aheadOf(origin, east, 10);
assert.ok(ahead.longitude > origin.longitude && Math.abs(ahead.latitude - origin.latitude) < 1e-9);

// Real bundled network: every match must be a sidewalk link and lie on the right of the heading.
const { DatabaseSync } = await import('node:sqlite').catch(() => ({}));
if (DatabaseSync) {
  const db = new DatabaseSync(new URL('../assets/walk_network_seoul_v2.db', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), { readOnly: true });
  const wrapper = { getAllAsync: async (sql, params) => db.prepare(sql).all(...params) };
  const sample = db.prepare('SELECT coordinates FROM roads WHERE crswk = 0 AND lnkg_len > 60 LIMIT 1 OFFSET 5000').get();
  const [[lon0, lat0], [lon1, lat1]] = JSON.parse(sample.coordinates);
  // Walk along that link, offset 3 m to its left, so the link itself is on the right.
  const dir = Math.atan2((lon1 - lon0) * Math.cos(lat0 * Math.PI / 180), lat1 - lat0);
  const offset = 3 / 111320;
  const walk = [0, 0.5, 1].map((t, i) => ({ id: String(i), location: {
    latitude: lat0 + (lat1 - lat0) * t + Math.sin(dir) * offset,
    longitude: lon0 + (lon1 - lon0) * t - Math.cos(dir) * offset / Math.cos(lat0 * Math.PI / 180),
    timestamp_ms: i * 5000,
  } }));
  const real = await matchSessionWalkways(wrapper, walk);
  for (const value of real.values()) {
    assert.equal(value.status, 'matched');
    assert.ok(value.distanceM <= 3.2, `expected the walked link within ~3 m, got ${value.distanceM}`);
    const crosswalk = db.prepare('SELECT crswk FROM roads WHERE id = ?').get(value.roadId).crswk;
    assert.equal(crosswalk, 0);
  }
  console.log('real network matches:', [...real.values()].map(v => `${v.roadId}@${v.distanceM.toFixed(2)}m`).join(', '));
} else {
  console.log('node:sqlite unavailable; skipped the bundled-network check');
}
console.log('walkway match tests passed');

// Link updates: at least two judgments in the session and a strict (>50%) majority.
{
  const { aggregateLinkUpdates, linkChange, linkUpdateText } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
  const line = [{ latitude: 0, longitude: 0 }];
  const matched = roadId => ({ status: 'matched', roadId, line, distanceM: 1, snapped: line[0], heading: { degrees: 0, source: 'gps' } });
  const verdict = v => (v ? { verdict: v } : null);
  const plan = [
    ['a1', 1, 'passable'], ['a2', 1, 'passable'], ['a3', 1, 'blocked'],        // 2/3 passable -> passable
    ['b1', 2, 'blocked'],                                                       // single judgment -> not applied
    ['c1', 3, 'passable'], ['c2', 3, 'blocked'],                                // 50% is not a majority
    ['d1', 4, 'hold'], ['d2', 4, 'hold'], ['d3', 4, 'blocked'],                 // hold majority keeps state
    ['e1', 5, 'blocked'], ['e2', 5, null], ['e3', 5, 'blocked'],                // unjudged capture does not count
    ['f1', 6, 'passable'], ['f2', 6, 'blocked'], ['f3', 6, 'hold'], ['f4', 6, 'passable'], // 2/4 -> no majority
  ];
  const records = plan.map(([id, , v]) => ({ id, decision: verdict(v) }));
  const matches = new Map(plan.map(([id, road]) => [id, matched(road)]));
  records.push({ id: 'x', decision: verdict('blocked') });
  matches.set('x', { status: 'none', heading: { degrees: 0, source: 'gps' } });
  const byRoad = new Map(aggregateLinkUpdates(records, matches).map(link => [link.roadId, link]));
  assert.equal(byRoad.size, 6);
  assert.equal(byRoad.get(1).majority, 'passable');
  assert.equal(linkChange(byRoad.get(1)), 'passable');
  assert.equal(byRoad.get(2).majority, null);
  assert.equal(linkUpdateText(byRoad.get(2)), '반영 안 함 · 판정 1회');
  assert.equal(byRoad.get(3).majority, null);
  assert.equal(byRoad.get(4).majority, 'hold');
  assert.equal(linkChange(byRoad.get(4)), null);
  assert.equal(byRoad.get(5).majority, 'blocked');
  assert.equal(byRoad.get(5).total, 2);
  assert.deepEqual(byRoad.get(5).recordIds, ['e1', 'e2', 'e3']);
  assert.equal(byRoad.get(6).majority, null);
  console.log('link update tests passed');
}

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import ts from 'typescript';

const modules = new Map();
function load(name) {
  if (modules.has(name)) return modules.get(name);
  const file = new URL('../src/' + name + '.ts', import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const exports = {};
  const require = createRequire(file);
  new Function('require', 'exports', outputText)(path => path.endsWith('.json') ? require(path) : load(path.slice(2)), exports);
  modules.set(name, exports);
  return exports;
}

const { routeCrossings, crossingDirection } = load('routeCrossings');
const { facilityReference, intersectionReference, intersectionCrosswalkSignals } = load('seoulSignalReference');
const { matchCrosswalkMapLinks } = load('crosswalkMapLinks');
const { timedSignal } = load('signalTiming');
const data = JSON.parse(readFileSync(new URL('../assets/seoulSignalReference.json', import.meta.url), 'utf8'));
const catalog = JSON.parse(readFileSync(new URL('../assets/intersections.json', import.meta.url), 'utf8')).locations;
const seongsu = catalog.find(point => point.id === '1716');
const sites = [
  ['06-0000000005', 'st'], ['06-0000003228', 'et'],
  ['06-0000040174', 'nt'], ['06-0000040352', 'wt'],
];

function candidate(id, [longitude, latitude]) {
  return { id, has_signal: 1, longitude, latitude, road_id: 42, distance_m: 0,
    fraction: 0.5, tgis_intersection_id: '82-0000003432', intersection_name: '성수사거리' };
}

function facilityRoute(id) {
  const { center, faces } = facilityReference(id);
  const axis = [faces[1][0] - faces[0][0], faces[1][1] - faces[0][1]];
  const coordinates = [-0.4, 0.4].map(scale => center.map((coordinate, i) => coordinate + scale * axis[i]));
  return { coordinates, crosswalks: [coordinates], crosswalk_candidates: [candidate(id, center)],
    links: [{ id: 42, from_fraction: 0.2, to_fraction: 0.8, crswk: 0 }] };
}

assert.equal(Object.keys(data.facilities).length, 11863);
const assignments = Object.values(data.facilities).filter(entry => entry.signal).map(entry => entry.signal.join(':'));
assert.equal(assignments.length, 2783);
assert.equal(new Set(assignments).size, assignments.length);

for (const [id, direction] of sites) {
  const route = facilityRoute(id);
  for (const coordinates of [route.coordinates, [...route.coordinates].reverse()]) {
    const [crossing] = routeCrossings({ ...route, coordinates }, catalog);
    assert.equal(crossing.facilityId, id);
    assert.equal(crossing.intersection.id, '1716');
    assert.equal(crossingDirection(crossing), direction);
    assert.equal(crossing.faces.length, 2);
  }
  assert.equal(routeCrossings({ ...route, links: [] }, catalog)[0].direction, undefined);
  const outside = [{ ...route.links[0], to_fraction: 0.4 }];
  assert.equal(routeCrossings({ ...route, links: outside }, catalog)[0].direction, undefined);
  const center = facilityReference(id).center;
  const perpendicular = route.coordinates.map(([lon, lat]) =>
    [center[0] - (lat - center[1]) / 0.79, center[1] + (lon - center[0]) * 0.79]);
  assert.equal(routeCrossings({ ...route, coordinates: perpendicular }, catalog)[0].direction, undefined);

  // A crossing-link candidate may sit up to 10 m beside the link; the route passes its projection.
  const scale = Math.cos(center[1] * Math.PI / 180);
  const [[ax, ay], [bx, by]] = route.coordinates;
  const length = Math.hypot((bx - ax) * scale, by - ay);
  const shift = ([lon, lat]) => [lon - (by - ay) / length * 8 / 111320 / scale, lat + (bx - ax) * scale / length * 8 / 111320];
  const beside = { ...route, coordinates: route.coordinates.map(shift), crosswalk_candidates: [{ ...candidate(id, center), distance_m: 8 }] };
  assert.equal(routeCrossings(beside, catalog)[0], undefined, 'A sidewalk candidate 8 m away is not passed');
  const edge = { ...beside, crosswalk_candidates: [{ ...beside.crosswalk_candidates[0], edge_point: shift(center) }] };
  assert.equal(crossingDirection(routeCrossings(edge, catalog)[0]), direction);
  const across = { ...edge, coordinates: perpendicular.map(([lon, lat]) => [lon + shift(center)[0] - center[0], lat + shift(center)[1] - center[1]]) };
  assert.equal(routeCrossings(across, catalog)[0]?.direction, undefined,
    'The physical axis check still applies to crossing-link candidates');
}

for (const ids of [
  ['06-0000008193', '06-0000008194'], ['06-0000002670', '06-0000056065'], ['06-0000000182', '06-0000000184'],
]) {
  const route = facilityRoute(sites[0][0]);
  const centers = route.coordinates.map((point, i) => point.map((n, axis) => n * 0.8 + route.coordinates[1 - i][axis] * 0.2));
  const crossings = routeCrossings({ ...route, crosswalk_candidates: ids.map((id, i) => candidate(id, centers[i])) }, catalog);
  assert.deepEqual(crossings.map(crossing => crossing.facilityId), ids);
  assert(crossings.every(crossing => !crossingDirection(crossing)));
  assert(ids.every(id => !facilityReference(id)?.signal));
}

const [west] = routeCrossings(facilityRoute(sites[3][0]), catalog);
const signal = { direction: 'wt', raw_state: 'protected-Movement-Allowed', status: 'green', remaining_seconds: 45 };
const latest = { id: '1716', mock: false, fresh: true, data_age_seconds: 15, observed_at: 1795833600,
  server_time: 1795833615, max_age_seconds: 30, signals: [signal] };
const mappedSignals = { ...latest, signals: [signal, { direction: 'nt', raw_state: 'stop-And-Remain', status: 'red', remaining_seconds: 4 }] };
const colors = (snapshot, elapsed) => Object.fromEntries(intersectionCrosswalkSignals('1716', snapshot, elapsed)
  .map(crosswalk => [crosswalk.direction, crosswalk.status]));
assert.deepEqual(colors(mappedSignals, 0), { st: 'unknown', et: 'unknown', nt: 'red', wt: 'green' });
assert.equal(colors(mappedSignals, 4).nt, 'unknown', 'Phase expiry must remove the map color');
assert.equal(colors({ ...mappedSignals, signals: [signal, signal] }, 0).wt, 'unknown', 'Duplicate direction is ambiguous');
for (const [snapshot, elapsed] of [[mappedSignals, 16], [{ ...mappedSignals, mock: true }, 0], [{ ...mappedSignals, id: '1717' }, 0]]) {
  assert(Object.values(colors(snapshot, elapsed)).every(status => status === 'unknown'));
}
assert.deepEqual(intersectionCrosswalkSignals('unknown'), []);
const mapCrosswalks = intersectionCrosswalkSignals('1716');
for (const crossing of mapCrosswalks) {
  assert.equal(crossing.direction, sites.find(([id]) => id === crossing.id)[1]);
  assert.deepEqual(crossing.axis, facilityReference(crossing.id).faces.map(face => face.slice(0, 2)));
}
const [mapSite, secondMapSite] = mapCrosswalks;
const firstLink = { facility_id: mapSite.id, road_id: 42, coordinates: JSON.stringify(mapSite.axis) };
const secondLink = { facility_id: secondMapSite.id, road_id: 42, coordinates: JSON.stringify(secondMapSite.axis) };
assert.equal(matchCrosswalkMapLinks(mapCrosswalks, [firstLink, secondLink]).size, 0, 'Do not color a shared link for two facilities');
assert.equal(matchCrosswalkMapLinks(mapCrosswalks, [firstLink, { ...firstLink, road_id: 43 }]).size, 0, 'Skip competing links');
assert.equal(matchCrosswalkMapLinks(mapCrosswalks, [{ ...firstLink, coordinates: 'broken' }]).size, 0);
const tooFar = mapSite.axis.map(([longitude, latitude]) => [longitude + 0.00025, latitude]);
assert.equal(matchCrosswalkMapLinks(mapCrosswalks, [{ ...firstLink, coordinates: JSON.stringify(tooFar) }]).size, 0);
const besideLink = mapSite.axis.map(([longitude, latitude]) => [longitude + 0.00008, latitude]);
assert.equal(matchCrosswalkMapLinks(mapCrosswalks, [{ ...firstLink, coordinates: JSON.stringify(besideLink) }]).size, 0,
  'A sidewalk candidate must pass within 5 m');
assert.equal(matchCrosswalkMapLinks(mapCrosswalks, [{ ...firstLink, status: 'crossing_edge', coordinates: JSON.stringify(besideLink) }])
  .get(mapSite.id).roadId, 42, 'A crossing-link candidate may sit up to 10 m beside the facility');
assert.equal(matchCrosswalkMapLinks(mapCrosswalks, [{ ...firstLink, status: 'crossing_edge', coordinates: JSON.stringify(tooFar) }]).size, 0);
assert.equal(matchCrosswalkMapLinks(mapCrosswalks, [firstLink]).get(mapSite.id).roadId, 42);
assert.deepEqual(timedSignal(latest, crossingDirection(west, latest), 2), { status: 'green', remaining: 43 });
assert.equal(crossingDirection(west, { ...latest, id: '1717' }), undefined);
assert.equal(crossingDirection(west, { ...latest, signals: [{ ...signal, direction: 'nt' }] }), undefined);
assert.equal(timedSignal(latest, 'wt', 16), null, 'A long countdown must expire when the observation goes stale');
assert.equal(timedSignal({ ...latest, observed_at: undefined }, 'wt', 0), null);
assert.equal(timedSignal({ ...latest, signals: [signal, signal] }, 'wt', 0), null);
for (const patch of [
  { remaining_seconds: null }, { remaining_seconds: 0 }, { remaining_seconds: 601 },
  { invalid_time: true }, { raw_state: '' }, { raw_state: 'permissive-Movement-Allowed' },
]) assert.equal(timedSignal({ ...latest, signals: [{ ...signal, ...patch }] }, 'wt', 0), null);

assert.equal(Object.keys(data.plans).length, 106);
for (const plan of Object.values(data.plans)) {
  assert.equal(plan.week.length, 7);
  for (const number of new Set(plan.week)) {
    const changes = plan.schedules[number];
    assert(changes?.length > 0);
    assert(changes.every(([minute, cycle], index) => cycle > 0 && (index === 0 || minute > changes[index - 1][0])));
  }
}
const reference = intersectionReference('82-0000003432');
assert.deepEqual(reference, intersectionReference(undefined, seongsu));
assert.deepEqual(reference, intersectionReference('638', seongsu));
assert.equal(Object.keys(data.planSiteByLegacyGroup).length, 102);
assert.equal(new Set([...Object.values(data.planSiteByLegacyGroup), ...Object.values(data.planSiteByIntersection)]).size, 106);
assert.equal(intersectionReference('82-9999999999', seongsu), null, 'A mismatched facility site must not fall back');
assert.deepEqual(reference.plan.schedules['1'], [[0, 150], [300, 170], [600, 170], [960, 170], [1260, 160], [1320, 150]]);
assert.equal(reference.observations.length, 19);
const sample = reference.observations.find(item => item.startKst.startsWith('2026-11-26T07:28:51'));
assert.deepEqual(sample.events.map(([offset, dirs]) => [Math.round(offset), dirs.join('+')]),
  [[0, 'nt+st'], [82, 'wt'], [122, 'et'], [170, 'nt+st']]);

if (process.argv[2]) {
  const routes = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  for (const [id, direction, samples] of routes) {
    for (const route of samples) {
      const crossing = routeCrossings(route, catalog).find(item => item.facilityId === id);
      assert(crossing, `Missing facility ${id} in local routing fixture`);
      assert.equal(crossing.direction, direction ?? undefined);
      if (crossing.intersection?.id === '1716') {
        assert.deepEqual(intersectionReference(crossing.tgisSite, crossing.intersection), reference);
      }
    }
  }
  console.log('Actual local routing DB: facility IDs and assigned or deferred directions passed.');
}
if (process.argv[3]) {
  const candidates = JSON.parse(readFileSync(process.argv[3], 'utf8'));
  const matches = matchCrosswalkMapLinks(mapCrosswalks, candidates);
  assert.deepEqual([...matches.values()].map(link => link.roadId), [235110, 141083, 60861, 143490]);
  for (const [id, link] of matches) {
    const row = candidates.find(candidate => candidate.facility_id === id && candidate.road_id === link.roadId);
    assert.deepEqual(link.coords, JSON.parse(row.coordinates).map(([longitude, latitude]) => ({ longitude, latitude })));
    assert(link.dashes.length > 1);
    assert.deepEqual(link.dashes[0][0], link.coords[0]);
    assert.deepEqual(link.dashes.at(-1)[1], link.coords.at(-1));
    assert.notDeepEqual(link.dashes[0][1], link.dashes[1][0]);
  }
  console.log('Administrator app SQLite: four Seongsu crossings matched exact walking link coordinates.');
}
console.log('Seoul facility identity, segment checks, live gates, plans and observations passed.');


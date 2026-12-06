import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const modules = new Map();
let response;
let requestedPath;
let requestedOptions;
let responseCode = 200;
let responseHeaders = new Headers();
modules.set('signalApi', { fetchSignalApi: async (path, options) => {
  requestedPath = path;
  requestedOptions = options;
  return { ok: responseCode >= 200 && responseCode < 300, status: responseCode,
    headers: responseHeaders, json: async () => response };
} });

function load(name) {
  if (modules.has(name)) return modules.get(name);
  const file = new URL(`../src/${name}.ts`, import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function('require', 'exports', outputText)(path => load(path.slice(2)), exports);
  modules.set(name, exports);
  return exports;
}

const { readWalkabilityArea, readRouteWalkability, walkabilityAreaPath } = load('walkability');
const first = { road_id: 42, status: 'blocked', observed_at_ms: 1795840200000 };
const second = { road_id: 43, status: 'passable', observed_at_ms: 1795840300000 };
assert.deepEqual(readWalkabilityArea({ version: 1, links: [first, second], truncated: true }),
  { links: new Map([[42, first], [43, second]]), truncated: true });
assert.deepEqual(readWalkabilityArea({ version: 1, links: [], truncated: false })?.links, new Map());
for (const invalid of [null, {}, { version: 2, links: [], truncated: false }, { version: 1, links: [], truncated: 'false' },
  { version: 1, links: [first, { ...first, status: 'passable' }], truncated: false },
  { version: 1, links: [{ ...first, status: 'hold' }], truncated: false },
  { version: 1, links: [{ ...first, observed_at_ms: 0 }], truncated: false }]) {
  assert.equal(readWalkabilityArea(invalid), undefined);
}
assert.deepEqual(readRouteWalkability([first, second], [{ id: 42 }]), [first]);
assert.deepEqual(readRouteWalkability([], [{ id: 42 }]), []);
assert.equal(readRouteWalkability(undefined, [{ id: 42 }]), undefined);

const region = { latitude: 37.5, longitude: 127, latitudeDelta: 0.02, longitudeDelta: 0.01 };
const target = new URL(walkabilityAreaPath(region), 'https://example.invalid');
assert.equal(target.pathname, '/v1/walkability');
assert.deepEqual(Object.fromEntries(target.searchParams), { west: '126.995', south: '37.49', east: '127.005', north: '37.51' });
assert.equal(walkabilityAreaPath({ ...region, latitudeDelta: 0.031 }), null);
assert.equal(walkabilityAreaPath({ ...region, longitudeDelta: 0 }), null);

const { fetchWalkingRoutes } = load('routesApi');
const route = { distance_m: 100, coordinates: [[127, 37.5], [127.001, 37.5]], crosswalks: [], links: [{ id: 42 }] };
const prefs = { slope: 'normal', crossings: 'normal', turns: 'normal' };
async function fetchRoute(payload) {
  response = payload;
  return (await fetchWalkingRoutes({ longitude: 127, latitude: 37.5 }, { longitude: 127.001, latitude: 37.5 },
    new AbortController().signal, prefs)).routes[0];
}
assert.deepEqual((await fetchRoute({ routes: [{ ...route, walkability: [first, second] }] })).walkability, [first]);
assert.equal((await fetchRoute(route)).walkability, undefined);
assert.equal((await fetchRoute({ ...route, walkability: [{ ...first, status: 'invalid' }] })).walkability, undefined);
assert.deepEqual((await fetchRoute({ ...route, walkability: [] })).walkability, []);
assert(requestedPath.startsWith('/routes?'));

const { fetchWalkabilitySnapshot, readCachedWalkability } = load('walkabilitySnapshot');
const { bundledRoadNetworkSha256, compatibleRoadNetworkSha256 } = load('walkNetwork');
const signal = new AbortController().signal;
const snapshot = { version: 1, network_sha256: bundledRoadNetworkSha256,
  links: [{ ...first, board_id: 'not-cached' }] };
response = snapshot;
responseHeaders = new Headers({ 'ETag': '"snap-v1"' });
const downloaded = await fetchWalkabilitySnapshot(undefined, signal);
assert.equal(requestedPath, `/v1/walkability/snapshot?network_sha256=${bundledRoadNetworkSha256}`);
assert.equal(downloaded.status, 'ready');
assert.equal(downloaded.snapshot.etag, '"snap-v1"');
assert(!downloaded.cache.includes('not-cached'));
assert.deepEqual(readCachedWalkability(downloaded.cache), downloaded.snapshot);
assert.equal(readCachedWalkability('{broken'), undefined);
assert.equal(readCachedWalkability(JSON.stringify({ data: { ...snapshot, network_sha256: '0'.repeat(64) } })), undefined);

responseCode = 304;
assert.equal((await fetchWalkabilitySnapshot(downloaded.snapshot, signal)).snapshot, downloaded.snapshot);
assert.equal(requestedOptions.headers['If-None-Match'], '"snap-v1"');
assert.equal(requestedOptions.signal, signal);
assert.equal((await fetchWalkabilitySnapshot(undefined, signal)).status, 'error');
for (const [code, expected] of [[401, 'unauthorized'], [403, 'unauthorized'], [404, 'unsupported'],
  [501, 'unsupported'], [503, 'unavailable'], [500, 'error']]) {
  responseCode = code;
  assert.equal((await fetchWalkabilitySnapshot(downloaded.snapshot, signal)).status, expected);
}
responseCode = 200;
for (const olderNetwork of compatibleRoadNetworkSha256) {
  response = { ...snapshot, network_sha256: olderNetwork };
  const compatible = await fetchWalkabilitySnapshot(downloaded.snapshot, signal);
  assert.equal(compatible.status, 'ready');
  assert.equal(JSON.parse(compatible.cache).data.network_sha256, olderNetwork);
  assert.deepEqual(readCachedWalkability(compatible.cache), compatible.snapshot);
}
response = { ...snapshot, network_sha256: '0'.repeat(64) };
assert.equal((await fetchWalkabilitySnapshot(downloaded.snapshot, signal)).status, 'incompatible');
response = { ...snapshot, links: [first, first] };
assert.equal((await fetchWalkabilitySnapshot(downloaded.snapshot, signal)).status, 'error');
response = { ...snapshot, links: [] };
const empty = await fetchWalkabilitySnapshot(downloaded.snapshot, signal);
assert.equal(empty.status, 'ready');
assert.equal(readCachedWalkability(empty.cache).links.size, 0);

console.log('Walkability snapshots, cache, viewport bounds and routing payloads passed.');

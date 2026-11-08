// Node 24+: exercise the same query/parser used by the Expo app.
import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  loadWalkLayer,
  maxRegionDelta,
  maxVisibleLines,
} from "../mobile/src/walkNetwork.ts";

const sourceUrl = new URL("../data/ped_network_seoul.geojson", import.meta.url);
const databaseUrl = new URL("../mobile/assets/walk_network_seoul_v2.db", import.meta.url);
const source = JSON.parse(readFileSync(sourceUrl, "utf8"));
const roads = source.features.flatMap((feature) => {
  if (feature.geometry.type !== "LineString") return [];
  const coordinates = feature.geometry.coordinates;
  return [{
    id: feature.properties.lnkg_id,
    coordinates,
    west: Math.min(...coordinates.map((point) => point[0])),
    east: Math.max(...coordinates.map((point) => point[0])),
    south: Math.min(...coordinates.map((point) => point[1])),
    north: Math.max(...coordinates.map((point) => point[1])),
  }];
});
const featuresById = new Map(source.features.filter(f => f.geometry.type === "LineString").map(f => [f.properties.lnkg_id, f]));
const sqlite = new DatabaseSync(databaseUrl, { readOnly: true });
let queryCount = 0;
let queryPlan;
const db = {
  async getAllAsync(sql, params) {
    queryCount++;
    queryPlan ??= sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params);
    return sqlite.prepare(sql).all(...params);
  },
};
const regionAt = (latitude, longitude, delta) => ({
  latitude, longitude, latitudeDelta: delta, longitudeDelta: delta,
});
const initial = regionAt(37.57, 126.94, 0.05);
const expectedRoads = (region) => roads.filter((road) =>
  road.east >= region.longitude - region.longitudeDelta / 2 &&
  road.west <= region.longitude + region.longitudeDelta / 2 &&
  road.north >= region.latitude - region.latitudeDelta / 2 &&
  road.south <= region.latitude + region.latitudeDelta / 2,
);
const percentile = (values, fraction) =>
  [...values].sort((a, b) => a - b)[Math.ceil(values.length * fraction) - 1];
let checked = 0;
async function check(region) {
  const before = queryCount;
  const layer = await loadWalkLayer(db, region);
  checked++;
  if (region.latitudeDelta > maxRegionDelta || region.longitudeDelta > maxRegionDelta) {
    assert.equal(layer.status, "zoom");
    assert.equal(queryCount, before, "Zoomed-out maps must not query the DB");
    assert.equal(layer.geojson.features.length, 0);
    return { layer, matches: 0 };
  }
  const expected = expectedRoads(region);
  assert.equal(layer.fetchedLines, Math.min(expected.length, maxVisibleLines + 1));
  assert.equal(layer.status, expected.length > maxVisibleLines ? "dense" : "ready");
  assert.deepEqual(
    layer.geojson.features.map((feature) => feature.id),
    expected.length > maxVisibleLines ? [] : expected.map((road) => road.id).sort((a, b) => a - b),
    "Indexed results must match a full source scan without duplicates or omissions",
  );
  for (const feature of layer.geojson.features) {
    assert.deepEqual(feature.geometry.coordinates, featuresById.get(feature.id).geometry.coordinates);
  }
  return { layer, matches: expected.length };
}

try {
  assert.equal(sqlite.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(sqlite.prepare("SELECT count(*) AS n FROM roads").get().n, roads.length);
  await check(initial);
  await check({ ...initial, latitudeDelta: 0.001 }); // Wide longitude span still gates queries.
  const outside = await check(regionAt(35, 129, 0.005));
  assert.equal(outside.matches, 0);
  // Citywide data exceeds the argument count limit of Math.min(...roads).
  const west = roads.reduce((value, road) => Math.min(value, road.west), Infinity);
  const east = roads.reduce((value, road) => Math.max(value, road.east), -Infinity);
  const south = roads.reduce((value, road) => Math.min(value, road.south), Infinity);
  const north = roads.reduce((value, road) => Math.max(value, road.north), -Infinity);
  const grid = [];
  for (const delta of [maxRegionDelta, 0.01, 0.006]) {
    const samples = [];
    for (let x = 0; x <= 20; x++) {
      for (let y = 0; y <= 20; y++) {
        samples.push(await check(regionAt(
          south + (north - south) * y / 20,
          west + (east - west) * x / 20,
          delta,
        )));
      }
    }
    const rendered = samples.filter(({ layer }) => layer.status === "ready");
    grid.push({
      delta,
      viewports: samples.length,
      denseViewports: samples.length - rendered.length,
      maximumMatchingLines: Math.max(...samples.map((sample) => sample.matches)),
      maximumRenderedLines: Math.max(...rendered.map(({ layer }) => layer.geojson.features.length)),
      maximumRenderedCoordinateBytes: Math.max(...rendered.map(({ layer }) => layer.coordinateBytes)),
      queryAndParseMedianMs: percentile(samples.map(({ layer }) => layer.loadMs), 0.5),
      queryAndParseP95Ms: percentile(samples.map(({ layer }) => layer.loadMs), 0.95),
    });
  }
  assert.ok(grid.some((item) => item.denseViewports > 0), "Dense viewport protection must be exercised");
  // Screens touching cell/road boundaries and containing only part of a segment.
  for (let i = 0; i < roads.length; i += Math.ceil(roads.length / 100)) {
    const road = roads[i];
    await check(regionAt((road.south + road.north) / 2, road.east, 0.0001));
  }
  // Every district must be represented and queryable, including outside Seodaemun.
  const districts = new Map();
  for (const road of roads) {
    const district = featuresById.get(road.id).properties.sgg_nm;
    if (!districts.has(district)) districts.set(district, road);
  }
  assert.equal(districts.size, 25);
  for (const road of districts.values()) {
    const sample = await check(regionAt((road.south + road.north) / 2, (road.west + road.east) / 2, 0.0001));
    assert.ok(sample.layer.geojson.features.some((feature) => feature.id === road.id));
  }
  const typical = await check(regionAt(37.57, 126.94, 0.01));
  const timings = [];
  for (let i = 0; i < 100; i++) {
    timings.push((await loadWalkLayer(db, regionAt(37.57, 126.94, 0.01))).loadMs);
  }
  console.log(JSON.stringify({
    sourceBytes: statSync(sourceUrl).size,
    databaseBytes: statSync(databaseUrl).size,
    sourceFeatures: source.features.length,
    districts: [...districts.keys()],
    maxVisibleLines,
    sourceRoads: roads.length,
    sourceVertices: roads.reduce((sum, road) => sum + road.coordinates.length, 0),
    sourceCoordinateBytes: sqlite.prepare("SELECT sum(length(coordinates)) AS n FROM roads").get().n,
    initialMatchingLinesBeforeCap: expectedRoads(initial).length,
    typicalViewport: {
      lines: typical.matches,
      vertices: typical.layer.geojson.features.reduce((sum, feature) => sum + feature.geometry.coordinates.length, 0),
      coordinateBytes: typical.layer.coordinateBytes,
      queryAndParseMedianMs: percentile(timings, 0.5),
      queryAndParseP95Ms: percentile(timings, 0.95),
    },
    grid,
    verifiedViewports: checked,
    queryPlan,
    note: "PC SQLite measurements; coordinate bytes are serialized payload, not Java/JS/native heap usage.",
  }, null, 2));
} finally {
  sqlite.close();
}

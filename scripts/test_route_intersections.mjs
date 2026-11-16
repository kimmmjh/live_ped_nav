import assert from 'node:assert/strict';
import { nearbyRouteIntersections, mergeIntersectionMarkers } from '../mobile/src/routeIntersections.ts';
const points = [
  { id: 'near', longitude: 126.941, latitude: 37.5701 },
  { id: 'further', longitude: 126.941, latitude: 37.5704 },
  { id: 'far', longitude: 127, latitude: 38 },
];
// A route without any tagged crosswalks must still retain nearby markers.
const route = { coordinates: [[126.94, 37.57], [126.942, 37.57]], crosswalks: [] };
const near = nearbyRouteIntersections(route.coordinates, points);
assert.deepEqual(near.map(p => p.id), ['near', 'further']);
assert.deepEqual(nearbyRouteIntersections([], points), []);
assert.deepEqual(nearbyRouteIntersections(route.coordinates, [points[2]]), []);
assert.deepEqual(nearbyRouteIntersections([[127, 38], [127.0001, 38]], points).map(p => p.id), ['far']);
assert.deepEqual(mergeIntersectionMarkers(false, points, near), near);
assert.deepEqual(mergeIntersectionMarkers(false, [], near), near); // Zoom gating doesn't hide route markers.
assert.equal(mergeIntersectionMarkers(true, points, near).length, 3); // No duplicates.
assert.deepEqual(mergeIntersectionMarkers(false, points, []), []);
console.log('Route marker proximity and toggle regression checks passed');

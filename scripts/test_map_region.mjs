import assert from 'node:assert/strict';
import { naverRegionToCenter } from '../mobile/src/mapRegion.ts';

// The query must cover the same bounds as Naver, not a viewport shifted SW.
for (const corner of [
  { latitude: 37.56, longitude: 126.93, latitudeDelta: 0.02, longitudeDelta: 0.01 },
  { latitude: 37.5, longitude: 126.8, latitudeDelta: 0.05, longitudeDelta: 0.04 },
]) {
  const result = naverRegionToCenter(corner);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-10);
  near(result.latitude - result.latitudeDelta / 2, corner.latitude);
  near(result.longitude - result.longitudeDelta / 2, corner.longitude);
  near(result.latitude + result.latitudeDelta / 2, corner.latitude + corner.latitudeDelta);
  near(result.longitude + result.longitudeDelta / 2, corner.longitude + corner.longitudeDelta);
}
console.log('Naver viewport bounds passed');

import type { Region } from './walkNetwork';

// Naver reports the south-west corner; our SQLite query expects the center.
export function naverRegionToCenter(region: Region): Region {
  return {
    latitude: region.latitude + region.latitudeDelta / 2,
    longitude: region.longitude + region.longitudeDelta / 2,
    latitudeDelta: region.latitudeDelta,
    longitudeDelta: region.longitudeDelta,
  };
}

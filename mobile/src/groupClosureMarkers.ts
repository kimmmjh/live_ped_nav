import type { Region } from './walkNetwork';
import type { Coord } from './walkingGuidance';

export type ClosureMarker = { id: number; point: Coord; observedAt?: number };
export const closureIconSize = 24;

export function groupClosureMarkers(markers: ClosureMarker[], region: Region, width: number, height: number) {
  const groups: { anchor: ClosureMarker; members: ClosureMarker[] }[] = [];
  if (width <= 0 || height <= 0 || region.longitudeDelta <= 0 || region.latitudeDelta <= 0) return groups;
  const dx = region.longitudeDelta * (closureIconSize + 4) / width;
  const dy = region.latitudeDelta * (closureIconSize + 4) / height;
  // Keep each icon on a real link. A fixed anchor prevents a chain of nearby links from hiding a distant one.
  for (const marker of [...markers].sort((a,b) => a.id - b.id)) {
    const [lon,lat] = marker.point;
    if (Math.abs(lon-region.longitude) > region.longitudeDelta/2 || Math.abs(lat-region.latitude) > region.latitudeDelta/2) continue;
    const nearby = groups.find(({anchor}) => Math.abs(anchor.point[0]-lon) <= dx && Math.abs(anchor.point[1]-lat) <= dy);
    if (nearby) nearby.members.push(marker);
    else groups.push({anchor: marker, members: [marker]});
  }
  return groups;
}

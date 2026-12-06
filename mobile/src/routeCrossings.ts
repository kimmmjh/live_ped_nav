import survey from '../assets/crosswalk_axes.json';
import signalMatches from '../assets/intersection_signal_matches.json';
import type { Intersection } from './intersections';
import type { Snapshot } from './signalTiming';
import type { WalkingRoute } from './useWalkingRoute';
import { meters, projectProgress, type Coord } from './walkingGuidance';

export const directionNames: Record<string, string> = { nt: '북', ne: '북동', et: '동', se: '남동', st: '남', sw: '남서', wt: '서', nw: '북서' };
const directions = Object.keys(directionNames);
// Facility points must lie on the selected route, allowing a small coordinate tolerance.
export const facilityPassToleranceMeters = 5;
export type RouteCrossing = {
  diagonal?: boolean; roadIds?: number[]; displayCoordinates?: Coord[]; referenceDirection?: string | null;
  paceExtent?: { start:number; length:number; source:'후보 보행로'|'태그 보행로' };
  crossingLengthMeters?: number; key: string; coordinates: Coord[]; center: Coord; along: number; endAlong: number;
  source?: 'facility_candidate'; facilityName?: string; hasSignal?: boolean; candidateCount?: number; signalFacilityCount?: number;
  intersection?: Intersection; direction?: string;
};

// Hypothesis: orient the crossing tangent clockwise around the intersection.
// Reversing the walking route must not reverse the chosen signal direction.
export function clockwiseBearing(line: Coord[], center: Coord): number | undefined {
  const a = line[0], b = line.at(-1);
  if (!a || !b) return;
  const scale = Math.cos(center[1] * Math.PI / 180);
  let dx = (b[0] - a[0]) * scale, dy = b[1] - a[1];
  const rx = ((a[0] + b[0]) / 2 - center[0]) * scale;
  const ry = (a[1] + b[1]) / 2 - center[1];
  const length = Math.hypot(dx, dy), radius = Math.hypot(rx, ry);
  const cross = rx * dy - ry * dx;
  if (length < 1e-7 || radius < 1e-7 || Math.abs(cross) / (length * radius) < 0.2) return;
  if (cross > 0) { dx = -dx; dy = -dy; }
  return (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
}

export function clockwiseDirection(line: Coord[], center: Coord): string | undefined {
  const bearing = clockwiseBearing(line, center);
  return bearing === undefined ? undefined : directions[Math.round(bearing / 45) % 8];
}

function pointOnLine(line:Coord[],position:number):Coord {
    let walked = 0;
    for (let i = 1; i < line.length; i++) {
      const length = meters(line[i - 1], line[i]);
      if (length > 0 && walked + length >= position) {
        const t = Math.max(0, Math.min(1, (position - walked) / length));
        return [line[i - 1][0] + t * (line[i][0] - line[i - 1][0]), line[i - 1][1] + t * (line[i][1] - line[i - 1][1])];
      }
      walked += length;
    }
    return line.at(-1)!;
}

// Use the path tangent within 3m on each side of the facility projection, not the entire road link.
export function routeTangent(line: Coord[], at: number): Coord[] {
  return [pointOnLine(line,Math.max(0, at - 3)), pointOnLine(line,at + 3)];
}

// Public, reviewed ID evidence. Signal freshness is checked separately at runtime.
const verifiedDuplicateSignals = signalMatches.groups.filter(group => group.preferredId !== null);
function matchIntersection(center: Coord, catalog: Intersection[], name?: string) {
  const nearby = catalog.map(point => ({ point, distance: meters(center, [point.longitude, point.latitude]) }))
    .filter(item => item.distance <= 70).sort((a, b) => a.distance - b.distance);
  const named = name ? nearby.filter(item => item.point.name.trim() === name.trim()) : [];
  const candidates = named.length ? named : nearby;
  if (named.length > 1) {
    const verified = verifiedDuplicateSignals.find(group =>
      group.name === name?.trim() && group.ids.length === named.length &&
      named.every(item => {
        const recorded = group.locations.find(point => point.id === item.point.id);
        return recorded && meters([item.point.longitude,item.point.latitude],
          [recorded.longitude,recorded.latitude]) <= 1;
      }));
    if (verified) return named.find(item => item.point.id === verified.preferredId)!.point;
  }
  return candidates[0] && (!candidates[1] || candidates[1].distance - candidates[0].distance >= 10)
    ? candidates[0].point : undefined;
}

// Signal-face pairs from rubik_pi/mobile/assets/seoulSignalReference.json.
// A surveyed crossing axis and a confirmed T-Data direction are independent evidence.
type RoadShape = {links:number[]; line:Coord[]};
type SurveyAxis = { id:string; intersectionId:string|null; center:Coord; shapes:RoadShape[]; single:boolean; direction:string|null };
const axes=survey.axes as unknown as SurveyAxis[];
const adjacent:Record<string,string>=survey.adjacent;
const fallback:Record<string,number[]>=survey.fallback;
export function allowsOriginalLink(id:string,road:number) {
  return !axisIds.has(id) && (!Object.hasOwn(fallback,id) || fallback[id].includes(road));
}
const axisIds=new Set(axes.map(f=>f.id));
const bySite=new Map<string,SurveyAxis[]>();
const byCell=new Map<string,SurveyAxis[]>();
const cell=(value:number)=>Math.floor(value/.002);
for(const f of axes) {
  const cellId=`${cell(f.center[0])}:${cell(f.center[1])}`;
  const group=byCell.get(cellId)??[];
  group.push(f); byCell.set(cellId,group);
  if(f.intersectionId) {
    const site=bySite.get(f.intersectionId)??[];
    site.push(f); bySite.set(f.intersectionId,site);
  }
}

function surveyedCrossing(f:SurveyAxis,shape:RoadShape,intersection?:Intersection):RouteCrossing {
  const length=shape.line.slice(1).reduce((sum,p,i)=>sum+meters(shape.line[i],p),0);
  // Manual T-Data binding for the diagonal at the Yonsei main gate.
  const diagonal = f.intersectionId === "2459" && f.id === "06-0000048620";
  return {diagonal,key:`facility-${f.id}`,center:pointOnLine(shape.line,length/2),coordinates:shape.line,roadIds:shape.links,intersection,hasSignal:true,
    referenceDirection:diagonal ? "nt" : f.direction,signalFacilityCount:f.single?1:undefined,along:0,endAlong:0,crossingLengthMeters:length};
}

export function referenceCrossings(intersection:Intersection) {
  return (bySite.get(intersection.id)??[]).filter(f=>f.shapes.length).map(f=>surveyedCrossing(f,f.shapes[0],intersection));
}

// At 르메이에르5차 the two surveys share the central signal pole and consecutive graph edges.
export function joinSplitSignalPassage(crossings: RouteCrossing[], onRoute: boolean): RouteCrossing[] {
  const first = crossings.find(c => c.intersection?.id === '3666' && c.key === 'facility-06-0000031828' && c.roadIds?.includes(140036));
  const second = crossings.find(c => c.intersection?.id === '3666' && c.key === 'facility-06-0000045227' && c.roadIds?.includes(178358));
  if (!first || !second || (first.referenceDirection && second.referenceDirection &&
      first.referenceDirection !== second.referenceDirection)) return crossings;
  if (onRoute && Math.max(first.along, second.along) - Math.min(first.endAlong, second.endAlong) > 4) return crossings;

  const joint: Coord = [126.9384539775, 37.5556245109];
  const towardJoint = (line: Coord[]) => meters(line[0], joint) < meters(line.at(-1)!, joint)
    ? [...line].reverse() : [...line];
  const a = towardJoint(first.coordinates), b = towardJoint(second.coordinates).reverse();
  if (meters(a.at(-1)!, joint) > 4 || meters(b[0], joint) > 4) return crossings;
  const coordinates = [...a, ...b];
  const length = coordinates.slice(1).reduce((sum, p, i) => sum + meters(coordinates[i], p), 0);
  const joined: RouteCrossing = { ...first, key: 'passage-3666-140036-178358', coordinates,
    center: pointOnLine(coordinates, length / 2), crossingLengthMeters: length, roadIds: [140036, 178358],
    along: Math.min(first.along, second.along), endAlong: Math.max(first.endAlong, second.endAlong),
    referenceDirection: first.referenceDirection || second.referenceDirection || null };
  return crossings.filter(c => c !== second).map(c => c === first ? joined : c);
}

// A surveyed subsegment and a facility point on its edge may describe one passage.
export function mergeSurveyCandidate(surveyed: RouteCrossing[], roadId: number, site: Intersection | undefined,
  hasSignal: number, centers: Coord[], direction?: string, along?: number, facilityIds: string[] = []): boolean {
  if (!site || hasSignal !== 1) return false;
  const tolerance = 8;
  const matches = surveyed.filter(c => c.intersection?.id === site.id &&
    (c.roadIds?.includes(roadId) || (facilityIds.length > 0 &&
      facilityIds.every(id => c.key === `facility-${adjacent[`${id}:${roadId}`]}`))) &&
    (along === undefined || (along >= c.along - tolerance && along <= c.endAlong + tolerance)) &&
    centers.every(center => projectProgress(center, c.coordinates).gap <= tolerance));
  if (matches.length !== 1) return false;
  const crossing = matches[0];
  if (!crossing.diagonal && crossing.referenceDirection === null && direction &&
      clockwiseDirection(crossing.coordinates, [site.longitude, site.latitude]) === direction) {
    crossing.referenceDirection = undefined;
    crossing.direction = direction;
  }
  return true;
}

function crossingsOnPath(route:WalkingRoute, catalog:Intersection[]) {
  const path=route.coordinates;
  const links=route.links;
  const roadIds=new Set(links?.map(link=>link.id));
  const cells=new Set<string>();
  for(let i=1;i<path.length;i++) {
    const [a,b]=[path[i-1],path[i]];
    // Include a margin around each segment for center-point and projected-route offsets.
    for(let x=cell(Math.min(a[0],b[0])-.00012);x<=cell(Math.max(a[0],b[0])+.00012);x++)
      for(let y=cell(Math.min(a[1],b[1])-.0001);y<=cell(Math.max(a[1],b[1])+.0001);y++) cells.add(`${x}:${y}`);
  }
  const sites=new Map(catalog.map(p=>[p.id,p]));
  const result:RouteCrossing[]=[];
  for(const key of cells) for(const f of byCell.get(key)??[]) {
    const site=f.intersectionId?sites.get(f.intersectionId):undefined;
    if(f.intersectionId&&!site) continue;
    for(const shape of f.shapes) {
      if(links && !shape.links.every(id=>roadIds.has(id))) continue;
      if(links && shape.links.length===2 && !links.some((link,i)=>{
        const next=links[i+1]?.id;
        const [first,second]=shape.links;
        return (link.id===first && next===second)||(link.id===second && next===first);
      })) continue;
      const crossing=surveyedCrossing(f,shape,site);
      const start=projectProgress(shape.line[0],path),end=projectProgress(shape.line.at(-1)!,path);
      // Rounded graph vertices and route slicing can differ by centimetres.
      if(Math.max(start.gap,end.gap)>0.25 || projectProgress(crossing.center,path).gap>0.25) continue;
      if(Math.abs(Math.abs(start.along-end.along)-crossing.crossingLengthMeters!)>0.5) continue;
      result.push({...crossing,along:Math.min(start.along,end.along),endAlong:Math.max(start.along,end.along)});
      break;
    }
  }
  return result;
}

export function routeCrossings(route: WalkingRoute | undefined, catalog: Intersection[], includeSurvey=true): RouteCrossing[] {
  if (!route) return [];
  // Join consecutive, nearly collinear crossing pieces (e.g. a median split).
  const lines: Coord[][] = [];
  for (const line of route.crosswalks) {
    if (line.length < 2 || meters(line[0], line.at(-1)!) < 0.5) continue;
    const prev = lines.at(-1);
    if (prev && meters(prev.at(-1)!, line[0]) < 1) {
      const a = prev[0], b = prev.at(-1)!, c = line.at(-1)!;
      const ux = (b[0] - a[0]) * 0.793, uy = b[1] - a[1];
      const vx = (c[0] - line[0][0]) * 0.793, vy = c[1] - line[0][1];
      if ((ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy)) > 0.9) {
        prev.push(...line.slice(1)); continue;
      }
    }
    lines.push([...line]);
  }
  const representedFacilities = new Set<string>();
  const tagged: RouteCrossing[] = lines.map((line, index) => {
    const a = line[0], b = line.at(-1)!;
    const crossingLengthMeters=line.slice(1).reduce((sum,p,i)=>sum+meters(line[i],p),0);
    const center=pointOnLine(line,crossingLengthMeters/2);
    const facility = (route.crosswalk_candidates ?? []).filter(p => allowsOriginalLink(p.id,p.road_id) &&
      projectProgress(p.edge_point ?? [p.longitude, p.latitude], line).gap <= facilityPassToleranceMeters
    ).sort((x, y) => meters(center, [x.longitude, x.latitude]) - meters(center, [y.longitude, y.latitude]))[0];
    if (facility) representedFacilities.add(facility.id);
    const intersection = matchIntersection(center, catalog, facility?.intersection_name);
    return { crossingLengthMeters, key: `crossing-${index}`, coordinates: line, center, hasSignal: facility?.has_signal === 1,
      signalFacilityCount: facility?.signal_facility_count,
      along: projectProgress(a, route.coordinates).along, endAlong: projectProgress(b, route.coordinates).along, intersection,
      direction: intersection ? clockwiseDirection(line, [intersection.longitude, intersection.latitude]) : undefined };
  });
  const points = (route.crosswalk_candidates ?? []).filter(point => allowsOriginalLink(point.id,point.road_id) &&
    projectProgress(point.edge_point ?? [point.longitude, point.latitude], route.coordinates).gap <= facilityPassToleranceMeters &&
    !representedFacilities.has(point.id)
  ).map(point => {
    const projection = projectProgress(point.edge_point ?? [point.longitude, point.latitude], route.coordinates);
    const coordinates = routeTangent(route.coordinates, projection.along);
    const intersection = matchIntersection([point.longitude, point.latitude], catalog, point.intersection_name);
    const direction = intersection ? clockwiseDirection(coordinates, [intersection.longitude, intersection.latitude]) : undefined;
    return { ...point, coordinates, intersection, direction, projectedAlong:projection.along, graphCenter:pointOnLine(route.coordinates,projection.along) };
  }).sort((a, b) => a.along_m - b.along_m);
  const surveyed = includeSurvey ? crossingsOnPath(route, catalog) : [];
  const groups: (typeof points)[] = [];
  for (const point of points) {
    if (mergeSurveyCandidate(surveyed, point.road_id, point.intersection, point.has_signal,
        [point.graphCenter], point.direction, point.projectedAlong, [point.id])) continue;
    const group = groups.find(items => point.tgis_intersection_id && point.road_id != null && items.every(other =>
      other.tgis_intersection_id === point.tgis_intersection_id && other.road_id === point.road_id &&
      other.has_signal === point.has_signal && other.direction === point.direction && other.intersection?.id === point.intersection?.id &&
      Math.abs(other.along_m - point.along_m) <= 35 &&
      meters([other.longitude, other.latitude], [point.longitude, point.latitude]) <= 35));
    if (group) group.push(point); else groups.push([point]);
  }
  const facilities: RouteCrossing[] = groups.map(group => {
    // Display grouping only, not a claim that several facilities are one physical crossing.
    // Use an actual middle facility point rather than inventing a location between roads.
    const point = group[Math.floor(group.length / 2)];
    return { key: `facility-${group.map(p => p.id).sort().join('-')}`, coordinates: point.coordinates,
      paceExtent: point.crossing_start_m!=null && point.crossing_length_m!=null && point.crossing_length_m>0
        ? {start:point.crossing_start_m,length:point.crossing_length_m,source:'후보 보행로' as const} : undefined,
      intersection: point.intersection, direction: point.direction, signalFacilityCount: point.signal_facility_count,
      center: point.graphCenter, along: Math.min(...group.map(p => p.along_m)),
      endAlong: Math.max(...group.map(p => p.along_m)), source: 'facility_candidate',
      facilityName: point.intersection_name, hasSignal: group.some(p => p.has_signal === 1), candidateCount: group.length };
  });
  return [...tagged, ...facilities, ...joinSplitSignalPassage(surveyed, true)].sort((a, b) => a.along - b.along);
}

export function crossingMatch(crossing: RouteCrossing, snapshot?: Snapshot, nearbyLinkCount?: number) {
  const bearing = crossing.intersection ? clockwiseBearing(crossing.coordinates,
    [crossing.intersection.longitude, crossing.intersection.latitude]) : undefined;
  const expected = bearing === undefined ? undefined : directions[Math.round(bearing / 45) % 8];
  const signals = snapshot?.signals.filter(s => directionNames[s.direction] && s.raw_state != null && s.raw_state !== '') ?? [];
  const available = [...new Set(signals.map(s => s.direction))];
  const differences = bearing === undefined ? [] : available.map(direction => {
    const angle = directions.indexOf(direction) * 45;
    const delta = Math.abs(angle - bearing);
    return { direction, angle, difference: Math.min(delta, 360 - delta) };
  }).sort((a, b) => a.difference - b.difference);
  // Equal-angle ties stay unresolved; use a tiny tolerance for coordinate rounding.
  const candidates = differences.filter(item => item.difference - differences[0].difference < 0.001).map(item => item.direction);
  const details = { bearing, expected, available, differences, candidates,
    returned: snapshot?.signals.map(s => s.direction) ?? [],
    facilityCount: crossing.signalFacilityCount ?? (crossing.source !== 'facility_candidate' ? nearbyLinkCount : undefined) };
  const result = (reason: string, direction?: string) => ({ ...details, reason, direction });
  if (!crossing.intersection) return result('교차로 연결 미확인');
  if (crossing.diagonal && !crossing.referenceDirection) return result('대각선 신호 연결 미확인');
  if (crossing.referenceDirection !== undefined) {
    if (crossing.referenceDirection) return result('시설물 신호 방위',crossing.referenceDirection);
    if (crossing.signalFacilityCount===1 && snapshot?.id===crossing.intersection.id && available.length===1)
      return result('단일 시설·단일 API 방위',available[0]);
    return result('시설물 신호 방위 미확인');
  }
  if (!snapshot) return result('API 응답 대기', expected);
  // A single populated API direction needs no geometric disambiguation.
  if (available.length === 1) return result('단일 API 방위 연결', available[0]);
  if (bearing === undefined) return result('시계방향 방위각 계산 불가');
  if (!available.length) return result('신호값 있는 API 방위 없음');
  if (candidates.length > 1) return result(`최소 각도 차이 동일 (${candidates.length}개)`);
  return result('방위각 차이 최소', candidates[0]);
}

export function crossingDirection(crossing: RouteCrossing, snapshot?: Snapshot, nearbyLinkCount?: number) {
  return crossingMatch(crossing, snapshot, nearbyLinkCount).direction;
}

// Compare the two crossing lines at their adjoining ends. Line vertex order can be reversed.
function continuesAcrossJunction(a: RouteCrossing, b: RouteCrossing): boolean {
  if (!a.hasSignal || !b.hasSignal || a.coordinates.length < 2 || b.coordinates.length < 2 ||
      Math.abs(b.along - a.endAlong) > 6) return false;
  const endsA = [a.coordinates[0], a.coordinates.at(-1)!];
  const endsB = [b.coordinates[0], b.coordinates.at(-1)!];
  const scale = Math.cos(a.center[1] * Math.PI / 180);
  for (const i of [0, 1]) for (const j of [0, 1]) {
    if (meters(endsA[i], endsB[j]) > 6) continue;
    const ax = (endsA[i][0] - endsA[1-i][0]) * scale, ay = endsA[i][1] - endsA[1-i][1];
    const bx = (endsB[1-j][0] - endsB[j][0]) * scale, by = endsB[1-j][1] - endsB[j][1];
    const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by);
    if (lengths > 0 && (ax*bx + ay*by) / lengths >= Math.SQRT1_2 - 1e-9) return true;
  }
  return false;
}

// Group repeated representations of one signal along a single nearby route passage.
// Use the resolved API direction when available: adjacent geometry sectors can map to it.
export function groupSignalCrossings(crossings: RouteCrossing[], responses: Record<string, { data?: Snapshot }> = {}, counts: Record<string, number> = {}): RouteCrossing[] {
  const groups: { direction?: string; items: RouteCrossing[] }[] = [];
  for (const crossing of [...crossings].sort((a, b) => a.along - b.along)) {
    const id = crossing.intersection?.id;
    const direction = id ? crossingDirection(crossing, responses[id]?.data, counts[id]) : undefined;
    const previous = groups.at(-1);
    const last = previous?.items.at(-1);
    const compatiblePassage = id && !crossing.diagonal && !last?.diagonal && last?.intersection?.id === id &&
      previous?.items.every(item => {
        const known = crossingDirection(item, responses[id]?.data, counts[id]);
        const sectors = known && direction ? Math.abs(directions.indexOf(known) - directions.indexOf(direction)) : 0;
        return Math.min(sectors, 8-sectors) <= 1 &&
          !(item.referenceDirection && crossing.referenceDirection && item.referenceDirection !== crossing.referenceDirection);
      }) && continuesAcrossJunction(last, crossing);
    const group = compatiblePassage ? previous : id && direction && groups.find(group => group.direction === direction && group.items.every(other =>
      !crossing.diagonal && !other.diagonal && other.intersection?.id === id && other.hasSignal === crossing.hasSignal &&
      Math.max(other.endAlong, crossing.endAlong) - Math.min(other.along, crossing.along) <= 35 &&
      meters(other.center, crossing.center) <= 35));
    if (group) group.items.push(crossing);
    else groups.push({ direction, items: [crossing] });
  }
  return groups.map(({ items }) => ({ ...(items.find(c => c.referenceDirection) ??
    items.find(c => c.intersection && crossingDirection(c, responses[c.intersection.id]?.data, counts[c.intersection.id])) ?? items[0]),
    along: items[0].along,
    // Only a single tagged crossing has a usable full extent; facility tangents are not lengths.
    crossingLengthMeters: items.length===1 ? items[0].crossingLengthMeters : undefined,
    paceExtent: items.map(c=>c.crossingLengthMeters ? {start:c.along,length:c.crossingLengthMeters,source:'태그 보행로' as const} : c.paceExtent)
      .find(extent=>extent!==undefined),
    endAlong: Math.max(...items.map(item => item.endAlong)),
    candidateCount: items.reduce((sum, item) => sum + (item.candidateCount ?? 1), 0),
  }));
}

// Shared marker/card presentation: retain separate passages in the underlying route.
export function uniqueSignalMarkers(crossings: RouteCrossing[], responses: Record<string, { data?: Snapshot }> = {}, counts: Record<string, number> = {}): RouteCrossing[] {
  const seen = new Set<string>();
  return crossings.filter(crossing => {
    const id = crossing.intersection?.id;
    const direction = id ? crossingDirection(crossing, responses[id]?.data, counts[id]) : undefined;
    if (!id || !direction) return true;
    const key = JSON.stringify([id, direction]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Median tagged-node crossing candidate length for signalized facilities in the bundled Seoul DB (7,626 edges).
const typicalSignalCrossingMeters = 22.4;

export function paceExtent(crossing:RouteCrossing) {
  if(crossing.crossingLengthMeters) return {start:crossing.along,length:crossing.crossingLengthMeters,source:'태그 보행로'};
  if(crossing.paceExtent) return crossing.paceExtent;
  const center=(crossing.along+crossing.endAlong)/2;
  return {start:Math.max(0,center-typicalSignalCrossingMeters/2),length:typicalSignalCrossingMeters,source:'시설물 중앙점 추정'};
}

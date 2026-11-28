import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import ts from '../mobile/node_modules/typescript/lib/typescript.js';
const source = readFileSync(new URL('../mobile/src/routeCrossings.ts', import.meta.url), 'utf8');
const matches = JSON.parse(readFileSync(new URL('../mobile/assets/intersection_signal_matches.json', import.meta.url),'utf8'));
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  .replace("import signalMatches from '../assets/intersection_signal_matches.json';", `const signalMatches = ${JSON.stringify(matches)};`)
  .replace("'./walkingGuidance'", JSON.stringify(pathToFileURL(new URL('../mobile/src/walkingGuidance.ts', import.meta.url).pathname).href));
const { clockwiseDirection, routeCrossings, crossingDirection, crossingMatch, groupSignalCrossings, uniqueSignalMarkers } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const center = [126.94, 37.57];
const north = [[126.9399,37.5702],[126.9401,37.5702]];
const south = [[126.9399,37.5698],[126.9401,37.5698]];
const east = [[126.9402,37.5699],[126.9402,37.5701]];
const west = [[126.9398,37.5699],[126.9398,37.5701]];
for (const [line, direction] of [[north,'et'],[east,'st'],[south,'wt'],[west,'nt']]) {
  assert.equal(clockwiseDirection(line, center), direction);
  assert.equal(clockwiseDirection([...line].reverse(), center), direction, 'Reversing a route must not reverse the signal');
}
assert.equal(clockwiseDirection([[126.94,37.5699],[126.94,37.5701]], center), undefined);
const intersection = {id:'1',name:'Test',longitude:center[0],latitude:center[1]};
const route = {coordinates: [...north,...east], crosswalks:[north,east]};
const crossings = routeCrossings(route,[intersection]);
assert.equal(crossings.length,2);
assert.equal(crossings[0].intersection.id, '1');
assert.equal(crossings[0].direction,'et');
assert.equal(crossings[1].direction,'st');
assert.equal(routeCrossings({...route,crosswalks:[]},[intersection]).length,0);
assert.equal(routeCrossings(route,[{...intersection,latitude:38}])[0].intersection,undefined);
assert.equal(routeCrossings(route,[intersection,{...intersection,id:'2',longitude:center[0]+0.00001}])[0].intersection,undefined);
const half = [126.94,37.5702];
assert.equal(routeCrossings({...route,crosswalks:[[north[0],half],[half,north[1]]]},[intersection]).length,1);
const snapshot = {signals:[{direction:'nt',raw_state:'stop-And-Remain'}]};
console.log('Crossing geometry, reversal, ambiguous centers, split links and singleton matching passed');
const facilityRoute = { ...route, crosswalks: [], crosswalk_candidates: [{id:'facility-1',longitude:126.94,latitude:37.5702,
  intersection_name:'Test',has_signal:1,along_m:12,status:'unverified'}] };
const facility = routeCrossings(facilityRoute,[intersection])[0];
assert.equal(facility.source,'facility_candidate');
assert.equal(facility.intersection.id,'1');
assert.equal(facility.hasSignal,true);
assert.equal(facility.direction,'et');
assert.equal(routeCrossings({...facilityRoute,crosswalks:[north]},[intersection]).length,1,'Do not duplicate an existing tagged crossing');
console.log('Facility candidates remain unverified and avoid tagged duplicates');
const base = {...facilityRoute.crosswalk_candidates[0],tgis_intersection_id:'tgis-1',road_id:10};
const clusteredRoute = {...facilityRoute,coordinates:[[base.longitude-0.0001,base.latitude],[base.longitude+0.0006,base.latitude]],crosswalk_candidates:[0,1,2,3].map(i => ({...base,id:`c${i}`,longitude:base.longitude+i*0.0001,along_m:12+i*9}))};
const clustered = routeCrossings(clusteredRoute,[intersection]);
assert.equal(clustered.length,1);
assert.equal(clustered[0].candidateCount,4);
assert.equal(clustered[0].along,12);
assert.equal(clustered[0].endAlong,39);
assert.equal(routeCrossings({...clusteredRoute,crosswalk_candidates:[...clusteredRoute.crosswalk_candidates,{...base,id:'other-road',road_id:11}]},[intersection]).length,2);
assert.equal(routeCrossings({...clusteredRoute,crosswalk_candidates:[...clusteredRoute.crosswalk_candidates,{...base,id:'other-junction',tgis_intersection_id:'tgis-2'}]},[intersection]).length,2);
assert.equal(routeCrossings({...clusteredRoute,crosswalk_candidates:[...clusteredRoute.crosswalk_candidates,{...base,id:'far',longitude:base.longitude+0.0005,along_m:57}]},[intersection]).length,2,'No unbounded chaining of nearby points');
console.log('Candidate grouping preserves separate links, intersections and bounded group extents');

const straightRoute = {...facilityRoute,coordinates:[[126.939,37.5702],[126.941,37.5702]]};
for (const [offset, expected] of [[0,1],[2.9,1],[3.1,1],[4.78,1],[4.9,1],[5.1,0],[10,0]]) {
  const sample = {...straightRoute,crosswalk_candidates:[{...base,latitude:base.latitude+offset/111320}]};
  assert.equal(routeCrossings(sample,[]).length,expected,`Facility ${offset}m from route`);
  assert.equal(routeCrossings({...sample,coordinates:[...sample.coordinates].reverse()},[]).length,expected);
}
console.log('Facility pass filter accepts points within 5m and rejects nearby sidewalk points');

const eastSignal = {signals:[{direction:'et',raw_state:'stop-And-Remain'}]};
const reversedFacility = routeCrossings({...straightRoute,coordinates:[...straightRoute.coordinates].reverse()},[intersection])[0];
assert.equal(reversedFacility.direction,facility.direction);
const noSignal = routeCrossings({...straightRoute,crosswalk_candidates:[{...base,has_signal:0}]},[intersection]);
assert.equal(noSignal.filter(c => c.hasSignal === true).length,0);
const namedIntersection = {...intersection,id:'named',name:'Named',longitude:126.94001};
const nameRoute = {...straightRoute,crosswalk_candidates:[{...base,intersection_name:'Named'}]};
assert.equal(routeCrossings(nameRoute,[intersection,namedIntersection])[0].intersection.id,'named');
const groupedMixed = routeCrossings({...clusteredRoute,crosswalk_candidates:[{...base,id:'signal',has_signal:1},{...base,id:'no-signal',has_signal:0}]},[intersection]);
assert.equal(groupedMixed.length,2, 'Do not combine signaled and unsignaled facilities');
assert.equal(groupedMixed.filter(c => c.hasSignal === true).length,1);
console.log('Signaled-only markers, named intersection matching, clockwise reversal and singleton mapping passed');


const compassSnapshot = (...codes) => ({signals: codes.map(direction => ({direction,raw_state:'stop-And-Remain'}))});
function crossingAt(bearing) {
  const radians = bearing * Math.PI / 180;
  const vx = Math.sin(radians), vy = Math.cos(radians);
  const scale = Math.cos(center[1] * Math.PI / 180);
  const midpoint = [center[0] - vy * 0.0002 / scale, center[1] + vx * 0.0002];
  return {...facility, signalFacilityCount:4, center:midpoint, along:0, endAlong:0,
    coordinates:[-1,1].map(sign => [midpoint[0]+sign*vx*0.0001/scale, midpoint[1]+sign*vy*0.0001])};
}
const southeast = crossingAt(150);
let match = crossingMatch(southeast, compassSnapshot('et','st'));
assert.equal(match.direction,'st');
assert.ok(Math.abs(match.bearing-150)<0.001);
assert.ok(Math.abs(match.differences[0].difference-30)<0.001);
assert.equal(crossingDirection(crossingAt(120),compassSnapshot('et','st')),'et');
assert.equal(crossingDirection(crossingAt(135),compassSnapshot('et','st')),undefined);
assert.equal(crossingMatch(crossingAt(135),compassSnapshot('et','st')).reason,'최소 각도 차이 동일 (2개)');
assert.equal(crossingDirection(crossingAt(359),compassSnapshot('nt','nw')),'nt');
assert.equal(crossingDirection(crossingAt(180),compassSnapshot('et','ne')),'et','No opposite-direction equivalence');
assert.equal(crossingDirection(southeast,compassSnapshot('nt')),'nt','Choose closest available without a 45-degree cutoff');
assert.equal(crossingDirection({...southeast,coordinates:[...southeast.coordinates].reverse()},compassSnapshot('et','st')),'st');
const invalidGeometry = {...southeast,coordinates:[]};
assert.equal(crossingMatch(invalidGeometry,compassSnapshot('et', 'st')).reason,'시계방향 방위각 계산 불가');
assert.equal(crossingDirection(invalidGeometry,compassSnapshot('et')),'et','Single API direction works even with multiple facility records and no geometry');
assert.equal(crossingDirection({...invalidGeometry,signalFacilityCount:undefined},compassSnapshot('nt')),'nt');
assert.equal(crossingDirection(invalidGeometry,{signals:[{direction:'et',raw_state:'stop-And-Remain'},{direction:'st',raw_state:''}]}),'et');
assert.equal(crossingDirection(invalidGeometry,{signals:[{direction:'et',raw_state:''}]}),undefined);
assert.equal(crossingDirection({...invalidGeometry,signalFacilityCount:1},compassSnapshot('et')),'et');
assert.equal(crossingMatch(southeast,{signals:[{direction:'et',raw_state:''}]}).reason,'신호값 있는 API 방위 없음');
assert.equal(crossingMatch(southeast).reason,'API 응답 대기');
const duplicate = (key, along, bearing=150, id='1') => ({...crossingAt(bearing),key,along,endAlong:along,intersection:{...intersection,id}});
const response = {'1':{data:compassSnapshot('et','st')}};
assert.equal(groupSignalCrossings([duplicate('a',0),duplicate('b',10)],response).length,1);
assert.equal(groupSignalCrossings([duplicate('a',0),duplicate('b',10,90)],response).length,2);
assert.equal(groupSignalCrossings([duplicate('a',0),duplicate('b',10,150,'2')],response).length,2);
assert.equal(groupSignalCrossings([duplicate('a',0),duplicate('b',30),duplicate('c',60)],response).length,2);
assert.equal(groupSignalCrossings([duplicate('a',0,135),duplicate('b',10,135)],response).length,2);
console.log('Continuous clockwise angle matching, wraparound, ties, reverse-route stability, singleton and grouping passed');

const remote = {...duplicate('remote',1000),center:[127.1,37.6]};
assert.equal(uniqueSignalMarkers([duplicate('a',0),remote],response).length,1,'Same signal is one map marker regardless of distance');
assert.equal(uniqueSignalMarkers([duplicate('a',0),duplicate('b',20,90)],response).length,2);
assert.equal(uniqueSignalMarkers([duplicate('a',0),duplicate('b',20,150,'2')],response).length,2);
assert.equal(uniqueSignalMarkers([duplicate('a',0,135),duplicate('b',20,135)],response).length,2,'Unresolved directions do not collapse');
const input=[duplicate('a',0),remote];
assert.equal(uniqueSignalMarkers(input,response)[0],input[0]);
assert.equal(input.length,2,'Display deduplication does not delete guidance passages');
const remaining=uniqueSignalMarkers(input.filter(c=>c.endAlong+10>=100),response);
assert.deepEqual(remaining.map(c=>c.key),['remote'],'After passing the first occurrence, the later visit still has a signal card');
const cards=groupSignalCrossings([duplicate('a',0),duplicate('b',60),duplicate('c',100)],response);
assert.equal(uniqueSignalMarkers(cards,response).length,1,'Cards collapse the same resolved signal even across separate 35m groups');
console.log('Map markers deduplicate by intersection and matched direction without distance limits');

// Real facility/road geometry: Yangji Building (Tdata 245), offset about 4.78m.
const yangjiLine=[[127.03287330446109,37.509091037481156],[127.03320084696824,37.50918248794929]];
const yangji=routeCrossings({coordinates:yangjiLine,crosswalks:[],crosswalk_candidates:[{
  id:'06-0000039979',intersection_name:'양지빌딩앞',has_signal:1,
  longitude:127.03306583939865,latitude:37.509099290112175,
  tgis_intersection_id:'6910',signal_facility_count:1,road_id:237401,distance_m:4.777693,
  along_m:16.328,status:'unverified'
}]},[{id:'245',name:'양지빌딩앞',longitude:127.0330716,latitude:37.5091027}]);
assert.equal(yangji.length,1);
assert.equal(yangji[0].hasSignal,true);
assert.equal(yangji[0].intersection.id,'245');
console.log('Yangji Building: actual 4.78m facility offset is included at 5m');
assert.ok(crossings[0].crossingLengthMeters > 10, 'Tagged full crossing geometry supplies length');
assert.equal(yangji[0].crossingLengthMeters, undefined, 'Facility direction tangent must never supply crossing length');
assert.equal(groupSignalCrossings([crossings[0],crossings[0]],{[crossings[0].intersection.id]:{data:eastSignal}})[0].crossingLengthMeters,undefined,'Ambiguous grouped geometry does not provide a length');

// Ibis Hotel has two identical named catalog points. Only the verified ID should win.
const ibisCatalog = JSON.parse(readFileSync(new URL('../mobile/assets/intersections.json',import.meta.url),'utf8')).locations;
const ibisPoint=[127.0574534076128,37.50533343884295];
const ibisRoute={coordinates:[[ibisPoint[0]-.0001,ibisPoint[1]],[ibisPoint[0]+.0001,ibisPoint[1]]],crosswalks:[],crosswalk_candidates:[{
  id:'06-0000009615',longitude:ibisPoint[0],latitude:ibisPoint[1],intersection_name:'이비스호텔',has_signal:1,along_m:8,status:'unverified'
}]};
const ibisCrossing=routeCrossings(ibisRoute,ibisCatalog)[0];
assert.equal(ibisCrossing.intersection.id,'4165','Verified live-signal ID resolves the duplicate hotel records');
assert.equal(ibisCrossing.hasSignal,true);
assert(crossingDirection(ibisCrossing,{signals:[{direction:'et',raw_state:'stop-And-Remain'},{direction:'wt',raw_state:'stop-And-Remain'}]}),'Matched hotel crossing can resolve the returned direction');
const extra={...ibisCatalog.find(p=>p.id==='4165'),id:'unverified-extra'};
assert.equal(routeCrossings(ibisRoute,[...ibisCatalog,extra])[0].intersection,undefined,'A new ambiguous ID must not be silently overridden');
const shifted=ibisCatalog.map(p=>p.id==='65534'?{...p,latitude:p.latitude+.00003}:p);
assert.equal(routeCrossings(ibisRoute,shifted)[0].intersection,undefined,'Override does not apply to physically separate candidate positions');

for (const group of matches.groups.filter(g=>g.preferredId)) {
  const point=group.locations[0];
  const line=[[point.longitude-.0001,point.latitude],[point.longitude+.0001,point.latitude]];
  const fixture={coordinates:line,crosswalks:[],crosswalk_candidates:[{id:'fixture',longitude:point.longitude,latitude:point.latitude,
    intersection_name:group.name,has_signal:1,along_m:1,status:'unverified'}]};
  assert.equal(routeCrossings(fixture,group.locations)[0].intersection?.id,group.preferredId,group.name);
}

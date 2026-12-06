import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import ts from '../mobile/node_modules/typescript/lib/typescript.js';
const source = readFileSync(new URL('../mobile/src/routeCrossings.ts', import.meta.url), 'utf8');
const matches = JSON.parse(readFileSync(new URL('../mobile/assets/intersection_signal_matches.json', import.meta.url),'utf8'));
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  .replace("'../assets/crosswalk_axes.json'",JSON.stringify(new URL('../mobile/assets/crosswalk_axes.json',import.meta.url).href)+" with { type: 'json' }").replace("import signalMatches from '../assets/intersection_signal_matches.json';", `const signalMatches = ${JSON.stringify(matches)};`)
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
assert.ok(yangji[0].crossingLengthMeters>15 && yangji[0].crossingLengthMeters<30,'Use the physical face span for the Yangji crossing');
assert.equal(groupSignalCrossings([crossings[0],crossings[0]],{[crossings[0].intersection.id]:{data:eastSignal}})[0].crossingLengthMeters,undefined,'Ambiguous grouped geometry does not provide a length');

// Ibis Hotel has two identical named catalog points. Only the verified ID should win.
const ibisCatalog = JSON.parse(readFileSync(new URL('../mobile/assets/intersections.json',import.meta.url),'utf8')).locations;
const ibisPoint=[127.0574534076128,37.50533343884295];
const ibisRoute={coordinates:[[127.057341235,37.505279618],[127.057585075,37.505361665]],crosswalks:[],crosswalk_candidates:[{
  id:'06-0000009615',longitude:ibisPoint[0],latitude:ibisPoint[1],intersection_name:'이비스호텔',has_signal:1,along_m:8,status:'unverified'
}]};
const ibisCrossing=routeCrossings(ibisRoute,ibisCatalog)[0];
assert.equal(ibisCrossing.intersection.id,'4165','Verified live-signal ID resolves the duplicate hotel records');
assert.equal(ibisCrossing.hasSignal,true);
assert.equal(crossingDirection(ibisCrossing,{signals:[{direction:'et',raw_state:'stop-And-Remain'},{direction:'wt',raw_state:'stop-And-Remain'}]}),undefined,'Known site does not establish the hotel crossing direction');
const legacyIbis={...ibisRoute,crosswalk_candidates:[{...ibisRoute.crosswalk_candidates[0],id:'unreferenced-ibis'}],coordinates:[ibisRoute.coordinates[0],ibisPoint]};
const extra={...ibisCatalog.find(p=>p.id==='4165'),id:'unverified-extra'};
assert.equal(routeCrossings(legacyIbis,[...ibisCatalog,extra])[0].intersection,undefined,'A new ambiguous ID must not be silently overridden');
const shifted=ibisCatalog.map(p=>p.id==='65534'?{...p,latitude:p.latitude+.00003}:p);
assert.equal(routeCrossings(legacyIbis,shifted)[0].intersection,undefined,'Override does not apply to physically separate candidate positions');

for (const group of matches.groups.filter(g=>g.preferredId)) {
  const point=group.locations[0];
  const line=[[point.longitude-.0001,point.latitude],[point.longitude+.0001,point.latitude]];
  const fixture={coordinates:line,crosswalks:[],crosswalk_candidates:[{id:'fixture',longitude:point.longitude,latitude:point.latitude,
    intersection_name:group.name,has_signal:1,along_m:1,status:'unverified'}]};
  assert.equal(routeCrossings(fixture,group.locations)[0].intersection?.id,group.preferredId,group.name);
}

const {paceExtent}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
assert.equal(paceExtent(crossings[0]).length,crossings[0].crossingLengthMeters);
assert.equal(paceExtent(facility).length,22.4);
assert.ok(Math.abs(paceExtent(facility).start-(facility.along-11.2))<1e-8);
const edgeFacility=routeCrossings({...facilityRoute,crosswalk_candidates:[{...base,crossing_start_m:4,crossing_length_m:18}]},[intersection])[0];
assert.deepEqual(paceExtent(edgeFacility),{start:4,length:18,source:'후보 보행로'});
assert.deepEqual(paceExtent(groupSignalCrossings([edgeFacility,edgeFacility])[0]),paceExtent(edgeFacility));

const church={id:'3125',name:'창천교회',longitude:126.9369194,latitude:37.5589423};
const {referenceCrossings}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const mapped=referenceCrossings(church);
assert.equal(mapped.length,1,'Only the west crossing has a walking graph connection');
const westAxis=[[126.936848274,37.558915413],[126.936851819,37.558973218],[126.93684627,37.559022694]];
assert.deepEqual(mapped[0].coordinates,westAxis,'Preserve the bend through the shared walking node');
const churchPass=coordinates=>routeCrossings({coordinates,crosswalks:[]},[church]);
for(const path of [westAxis,[...westAxis].reverse()]){
  const passed=churchPass(path);
  assert.equal(passed.length,1);
  assert.equal(crossingDirection(passed[0]),'nt');
}
assert.equal(churchPass([[126.93633,37.558964],[126.936852,37.558973]]).length,0,'West approach ends at a corner');
const southPass=churchPass([[126.936977,37.558868],[126.936866,37.558869]]);
assert.equal(southPass.length,0,'Signal-face geometry alone cannot create a crossing');
assert.equal(routeCrossings({coordinates:westAxis,links:[{id:110178},{id:165370}],crosswalks:[]},[church]).length,0,'A nearby branch does not complete the crossing');
assert.equal(routeCrossings({coordinates:westAxis,links:[{id:110178},{id:250121}],crosswalks:[]},[church]).length,1);

const yonsei = {id:'2459',name:'연세대',latitude:37.5600465,longitude:126.9369036};
const gatePoint = [126.9366031567,37.5600614819];
const gatePath = [[126.9365862574,37.5602546533],[126.9366210921,37.5598564675]];
const gateCandidate = {id:'06-0000040652',has_signal:1,intersection_name:yonsei.name,road_id:126073,
  longitude:126.9366140605,latitude:37.5600620812,edge_point:gatePoint,along_m:21.5};
for (const coordinates of [gatePath,[...gatePath].reverse()]) {
  const passages=routeCrossings({coordinates,links:[{id:126073}],crosswalks:[],crosswalk_candidates:[gateCandidate]},[yonsei]);
  assert.equal(passages.length,1);
  assert.equal(passages[0].direction,'nt');
}
const {mergeSurveyCandidate}=await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
const gateLines=referenceCrossings(yonsei);
assert.equal(mergeSurveyCandidate(gateLines,126073,yonsei,1,[gatePoint],'nt'),true);
assert.equal(gateLines.find(c=>c.roadIds.includes(126073)).direction,'nt');
assert.equal(mergeSurveyCandidate(gateLines,12876,yonsei,1,[gatePoint],'nt'),false);

const sinchon = JSON.parse(readFileSync(new URL('../mobile/assets/intersections.json',import.meta.url))).locations.find(p=>p.id==='23665');
const rotaryPath=[[126.936153894,37.555539036],[126.936052784,37.555395378],[126.935865913,37.555296064]];
const rotaryPoint={id:'06-0000031800',road_id:36735,longitude:126.936033327,latitude:37.555332801,
  edge_point:[126.936002842,37.555368836],intersection_name:sinchon.name,has_signal:1,along_m:23.6};
for(const reverse of [false,true]){
  const coordinates=reverse?[...rotaryPath].reverse():rotaryPath;
  const links=(reverse?[36735,23448]:[23448,36735]).map(id=>({id}));
  const entries=routeCrossings({coordinates,links,crosswalks:[],crosswalk_candidates:[rotaryPoint]},[sinchon]);
  assert.deepEqual(entries.map(c=>c.key),['facility-06-0000046052']);
}
const onlyApproach=routeCrossings({coordinates:rotaryPath.slice(1),links:[{id:36735}],crosswalks:[],
  crosswalk_candidates:[rotaryPoint]},[sinchon]);
assert.deepEqual(onlyApproach.map(c=>c.key),['facility-06-0000031800']);
assert.equal(mergeSurveyCandidate(referenceCrossings(sinchon),36735,sinchon,1,[rotaryPoint.edge_point],undefined,undefined,[rotaryPoint.id]),true);

const leMeilleur = {id:'3666',name:'르메이에르5차',latitude:37.5556278,longitude:126.9384302};
const leMeilleurPath=[[126.938573916,37.555426234],[126.938453978,37.555624511],[126.938378108,37.555722019]];
for (const reverse of [false,true]) {
  const ids=reverse?[178358,140036]:[140036,178358];
  const coordinates=reverse?[...leMeilleurPath].reverse():leMeilleurPath;
  const cs=routeCrossings({coordinates,links:ids.map(id=>({id})),crosswalks:[]},[leMeilleur]);
  assert.deepEqual(cs.map(c=>c.key),['passage-3666-140036-178358']);
  assert.ok(Math.abs(cs[0].endAlong-cs[0].along-cs[0].crossingLengthMeters)<0.1);
}
const oneHalf=routeCrossings({coordinates:leMeilleurPath.slice(1),links:[{id:178358}],crosswalks:[]},[leMeilleur]);
assert.deepEqual(oneHalf.map(c=>c.key),['facility-06-0000045227']);

const hongdae = {id:'21219',name:'홍대역2번출구(연등)',latitude:37.5572065,longitude:126.9242219};
const hongdaePath=[[126.924387289,37.55707242],[126.924227877,37.557209179],[126.924085187,37.557331593]];
for(const reverse of [false,true]){
  const coordinates=reverse?[...hongdaePath].reverse():hongdaePath;
  const links=(reverse?[151531,203707]:[203707,151531]).map(id=>({id}));
  const cs=routeCrossings({coordinates,links,crosswalks:[]},[hongdae]);
  assert.equal(cs.length,2);
  assert.equal(groupSignalCrossings(cs).length,1);
  const conflicting=cs.map((c,i)=>({...c,referenceDirection:i?'et':'nt'}));
  assert.equal(groupSignalCrossings(conflicting).length,2);
}

const diagonalPath=[[126.937069564,37.559847553],[126.936839416,37.560044244],[126.936625572,37.560221977]];
for (const reversed of [false,true]) {
  const coordinates=reversed?[...diagonalPath].reverse():diagonalPath;
  const links=(reversed?[262176,250375]:[250375,262176]).map(id=>({id}));
  const [diag]=routeCrossings({coordinates,links,crosswalks:[]},[yonsei]).filter(c=>c.diagonal);
  assert.equal(diag.key,'facility-06-0000048620');
  for (const dirs of [['nt'],['st','wt']]) {
    assert.equal(crossingDirection(diag,{...compassSnapshot(...dirs),id:yonsei.id}),'nt');
  }
  assert.equal(routeCrossings({coordinates:coordinates.slice(0,2),links:links.slice(0,1),crosswalks:[]},[yonsei]).some(c=>c.diagonal),false);
}
assert.equal(referenceCrossings(yonsei).filter(c=>c.diagonal).length,1);

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import ts from '../mobile/node_modules/typescript/lib/typescript.js';
const source = readFileSync(new URL('../mobile/src/routeCrossings.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
  .replace("'./walkingGuidance'", JSON.stringify(pathToFileURL(new URL('../mobile/src/walkingGuidance.ts', import.meta.url).pathname).href));
const { clockwiseDirection, routeCrossings, crossingDirection } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);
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
assert.equal(crossingDirection(crossings[0],snapshot,1),'nt');
assert.equal(crossingDirection(crossings[0],snapshot,4),undefined,'One API direction must not imply one physical crossing');
assert.equal(crossingDirection(crossings[0],{signals:[...snapshot.signals,{direction:'et',raw_state:'stop-And-Remain'}]},4),'et');
console.log('Crossing geometry, reversal, ambiguous centers, split links and singleton matching passed');
const facilityRoute = { ...route, crosswalks: [], crosswalk_candidates: [{id:'facility-1',longitude:126.94,latitude:37.5702,
  intersection_name:'Test',has_signal:1,along_m:12,status:'unverified'}] };
const facility = routeCrossings(facilityRoute,[intersection])[0];
assert.equal(facility.source,'facility_candidate');
assert.equal(facility.intersection,undefined);
assert.equal(crossingDirection(facility,snapshot,1),undefined,'Point candidates must not invent a signal direction');
assert.equal(routeCrossings({...facilityRoute,crosswalks:[north]},[intersection]).length,1,'Do not duplicate an existing tagged crossing');
console.log('Facility candidates remain unverified and avoid tagged duplicates');

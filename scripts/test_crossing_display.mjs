import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from '../mobile/node_modules/typescript/lib/typescript.js';
const code=ts.transpileModule(fs.readFileSync('mobile/src/crossingDisplay.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText.replace("'./walkingGuidance'",JSON.stringify(new URL('../mobile/src/walkingGuidance.ts',import.meta.url).href));
const {crossingDisplay,crossingLineCoordinates}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const crossing={center:[127,37.5002],coordinates:[[126.9999,37.5002],[127.0001,37.5002]],intersection:{longitude:127,latitude:37.5}};
assert.deepEqual(crossingDisplay(crossing),{label:'위쪽 횡단보도',axis:'↔ 동서 횡단'});
assert.deepEqual(crossingDisplay({...crossing,coordinates:[...crossing.coordinates].reverse()}),crossingDisplay(crossing),'Walking direction does not flip a bidirectional crossing label');
assert.deepEqual(crossingDisplay({...crossing,center:[127.0002,37.5],coordinates:[[127.0002,37.4999],[127.0002,37.5001]]}),{label:'오른쪽 횡단보도',axis:'↕ 남북 횡단'});
console.log('Map crossing labels: actual position, crossing axis and reversed walking direction passed');

const road=[[127,37.5],[127.001,37.5],[127.002,37.5]];
assert.equal(crossingLineCoordinates(road,true,30),road,'Tagged crosswalk uses the entire stored line');
const local=crossingLineCoordinates(road,false,40);
const {meters}=await import('../mobile/src/walkingGuidance.ts');
assert(Math.abs(local.slice(1).reduce((sum,p,i)=>sum+meters(local[i],p),0)-30)<0.1,'Point-only display expands from 6m to 30m');
assert(local[0][0]>=road[0][0]&&local.at(-1)[0]<=road.at(-1)[0]);

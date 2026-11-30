import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from '../mobile/node_modules/typescript/lib/typescript.js';
const guidance=new URL('../mobile/src/walkingGuidance.ts',import.meta.url).href;
const code=ts.transpileModule(fs.readFileSync(new URL('../mobile/src/navigation.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText.replace("'./walkingGuidance'",JSON.stringify(guidance));
const {buildManeuvers,nextManeuver,navigationProgress,completedRoute,arrivalState,trackDeviation,needsReroute,remainingMinutes}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
const left=[[127,37],[127.001,37],[127.001,37.001]];
const turns=buildManeuvers(left);
assert.deepEqual(turns.map(t=>t.kind),['left','arrival']);
assert.equal(buildManeuvers([...left].reverse())[0].kind,'right');
assert.equal(nextManeuver(turns,turns[0].along+7).kind,'arrival');
assert.equal(buildManeuvers([[127,37],[127.0005,37.00001],[127.001,37]]).length,1,'Ignore slight geometry jitter');
const progress=navigationProgress([127.001,37.0005],left);
assert.ok(progress.gap<.01&&progress.along<progress.total);
const traveled=completedRoute(left,progress.along);
assert.equal(traveled.length,3);
assert.ok(Math.abs(traveled[2][1]-37.0005)<1e-8);
assert.deepEqual(completedRoute(left,null),[]);
const fix={latitude:37.001,longitude:127.001,accuracy:5,speed:1,timestamp:10000};
assert.equal(arrivalState(fix,5,0,[127.001,37.001]),'arrived');
assert.equal(arrivalState(fix,500,0,[127.001,37.001]),'walking','Passing destination earlier in path is not arrival');
assert.equal(arrivalState(fix,5,0,[127.002,37.001]),'nearby','Snapped path endpoint is not the actual destination');
assert.equal(arrivalState({...fix,accuracy:40},5,0,[127.001,37.001]),'walking');
let deviation=trackDeviation(null,fix,70);
assert.equal(needsReroute(deviation),false);
for(let i=0;i<10;i++) deviation=trackDeviation(deviation,fix,70);
assert.equal(deviation.samples,1,'Timer updates are not distinct GPS fixes');
for(const timestamp of [12000,14000,16000]) deviation=trackDeviation(deviation,{...fix,timestamp},70);
assert.equal(needsReroute(deviation),false,'Do not announce departure on a brief GPS jump');
deviation=trackDeviation(deviation,{...fix,timestamp:18000},70);
assert.equal(needsReroute(deviation),true);
assert.equal(needsReroute(trackDeviation(deviation,{...fix,timestamp:19000},40)),true,'Confirmed departure persists across threshold jitter');
assert.equal(trackDeviation(deviation,{...fix,timestamp:19000},25),null,'Returning to route clears departure');
assert.equal(needsReroute(trackDeviation(deviation,{...fix,timestamp:30000},70)),false,'Long GPS gap resets confirmation');
for(const gap of [34,36,40,50,60]) assert.equal(trackDeviation(null,{...fix,accuracy:20},gap),null,'Allow map and GPS error before counting departure');
assert.equal(trackDeviation(null,{...fix,accuracy:80},100),null,'Inaccurate fixes cannot trigger departure');
assert.equal(remainingMinutes(120,1).minutes,2);
assert.equal(remainingMinutes(120,null).estimated,true);
console.log('Navigation: turns, jitter, progress, traveled geometry, arrival and off-route confirmation passed');
// Device registration is covered by test_signal_api.mjs; over plain HTTP it is a direct fetch.
const apiCode=ts.transpileModule(fs.readFileSync(new URL('../mobile/src/routesApi.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
  .replace("import { baseUrl, fetchSignalApi } from './signalApi';",
    "const baseUrl=process.env.EXPO_PUBLIC_SIGNAL_API_URL; const fetchSignalApi=(path,options)=>fetch(baseUrl+path,options);");
assert.ok(!apiCode.includes('./signalApi'),'routesApi signalApi import stub');
process.env.EXPO_PUBLIC_SIGNAL_API_URL='http://navigation.test';
const {fetchWalkingRoutes}=await import('data:text/javascript;base64,'+Buffer.from(apiCode).toString('base64'));
const savedFetch=globalThis.fetch;
try {
  const route={coordinates:left,crosswalks:[],distance_m:200};
  const controller=new AbortController();
  globalThis.fetch=async(url,options)=>{
    assert.equal(options.signal,controller.signal);
    assert.ok(url.includes('origin_lon=127.001'));
    return {ok:true,json:async()=>({routes:[route]})};
  };
  assert.equal((await fetchWalkingRoutes(fix,fix,controller.signal)).routes.length,1);
  globalThis.fetch=async url=>{
    assert.ok(url.includes('prefer_slope=high&prefer_crossings=low&prefer_turns=normal'));
    return {ok:true,json:async()=>({routes:[route]})};
  };
  await fetchWalkingRoutes(fix,fix,controller.signal,{slope:'high',crossings:'low',turns:'normal'});
  for(const payload of [null,{routes:[]},{routes:{}},{routes:[null]},{routes:[{...route,coordinates:[[0,0],[NaN,0]]}]}]) {
    globalThis.fetch=async()=>({ok:true,json:async()=>payload});
    await assert.rejects(()=>fetchWalkingRoutes(fix,fix,controller.signal));
  }
  globalThis.fetch=async()=>({ok:false,json:async()=>({error:'서버 오류'})});
  await assert.rejects(()=>fetchWalkingRoutes(fix,fix,controller.signal),/서버 오류/);
} finally {globalThis.fetch=savedFetch;}
console.log('Routing client: coordinates, cancellation signal and malformed/server errors passed (no network calls)');

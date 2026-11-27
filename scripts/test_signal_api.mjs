import assert from 'node:assert/strict';
process.env.EXPO_PUBLIC_SIGNAL_API_URL='http://local.test:8000';
const {fetchSignalApi}=await import('../mobile/src/signalApi.ts');
const saved=globalThis.fetch;
try {
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,'http://local.test:8000/health');
    assert.equal(options.headers,undefined);
    return {ok:true,status:200,json:async()=>({ok:true})};
  };
  assert.deepEqual(await (await fetchSignalApi('/health')).json(),{ok:true});
  for(const phase of ['headers','body']) {
    globalThis.fetch=phase==='headers'?()=>new Promise(()=>{}):async()=>({ok:true,status:200,json:()=>new Promise(()=>{})});
    const controller=new AbortController();
    const result=fetchSignalApi('/health',{signal:controller.signal});
    await new Promise(resolve=>setTimeout(resolve,1));
    controller.abort();
    await assert.rejects(result,{name:'AbortError'});
  }
  let called=false;
  globalThis.fetch=async()=>{called=true;throw new Error('should not run');};
  const cancelled=new AbortController();cancelled.abort();
  await assert.rejects(fetchSignalApi('/health',{signal:cancelled.signal}),{name:'AbortError'});
  assert.equal(called,false);
  globalThis.fetch=async()=>({ok:false,status:401,json:async()=>({error:'Unauthorized'})});
  const denied=await fetchSignalApi('/health');assert.equal(denied.status,401);assert.equal(denied.ok,false);
  console.log('Signal API: local request, hanging fetch/body cancellation, pre-abort and HTTP errors passed');
} finally {globalThis.fetch=saved;}

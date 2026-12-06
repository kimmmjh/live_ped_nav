import assert from 'node:assert/strict';
import { transitionColor, observedPhase, displaySignal, nextPollMs, unknownReason, isInvalidSignalData } from '../mobile/src/signalTiming.ts';

const signal = { direction: 'nt', status: 'green', remaining_seconds: 3 };
const evidence = { status: 'green', expires: 3000 };
assert.deepEqual(displaySignal(signal, true, 2, evidence, 2000), { status: 'green', remaining: 1 });
assert.deepEqual(displaySignal(signal, true, 3, evidence, 3000), { status: 'red', remaining: null });
assert.equal(displaySignal(signal, true, 8, evidence, 8000).status, 'red');
assert.equal(displaySignal(signal, true, 12.999, evidence, 12999).status, 'red');
assert.equal(displaySignal(signal, true, 13, evidence, 13000).status, 'unknown');
const unknown = { direction: 'nt', status: 'unknown', remaining_seconds: null };
assert.equal(displaySignal(unknown, true, 0, undefined, 0).status, 'unknown');
assert.equal(displaySignal(unknown, false, 0, evidence, 4000).status, 'red');
assert.equal(displaySignal(unknown, false, 0, evidence, 9000).status, 'red');
assert.equal(displaySignal(unknown, false, 0, evidence, 13000).status, 'unknown');
assert.equal(displaySignal(unknown, true, 0, { status: 'red', expires: 3000 }, 3000).status, 'green');
// A new confirmed response takes precedence over the temporary opposite color.
assert.equal(displaySignal({ ...signal, remaining_seconds: 12 }, true, 0, evidence, 4000).status, 'green');
const snapshot = { fresh: true, data_age_seconds: 0, max_age_seconds: 30, signals: [signal] };
assert.equal(nextPollMs(snapshot, 100), 2900);
assert.equal(nextPollMs({ ...snapshot, signals: [] }, 100), 2000);
assert.equal(nextPollMs({ ...snapshot, signals: [unknown] }, 100), 2000);
assert.equal(nextPollMs(snapshot, 5000), 1000);
assert.equal(nextPollMs({ ...snapshot, signals: [{ ...signal, remaining_seconds: 90 }] }, 200), 89800);
assert.equal(nextPollMs({ ...snapshot, signals: [
  { ...signal, remaining_seconds: 90 }, { ...signal, direction: 'et', remaining_seconds: 45 },
] }, 200), 44800);
assert.equal(nextPollMs({ ...snapshot, signals: [{ ...signal, remaining_seconds: null }] }, 200), 10000);
assert.deepEqual(displaySignal({ ...signal, remaining_seconds: 90 }, true, 60,
  { status: 'green', expires: 90000 }, 60000), { status: 'green', remaining: 30 });
assert.deepEqual(displaySignal({ ...signal, remaining_seconds: 90 }, true, 90,
  { status: 'green', expires: 90000 }, 90000), { status: 'red', remaining: null });
console.log('Signal transition, bounded fallback, and polling tests passed');
assert.match(unknownReason(unknown, { ...snapshot, data_age_seconds: null }, 0, undefined, 0), /시각 없음/);
assert.match(unknownReason(unknown, { ...snapshot, data_age_seconds: -2 }, 0, undefined, 0), /미래/);
assert.match(unknownReason(unknown, { ...snapshot, fresh: false, data_age_seconds: 40 }, 2, undefined, 0), /42초 전/);
assert.match(unknownReason({ ...unknown, raw_state: null }, snapshot, 0, undefined, 0), /상태 값 없음/);
assert.match(unknownReason({ ...unknown, raw_state: 'unavailable' }, snapshot, 0, undefined, 0), /지원하지 않는/);
assert.match(unknownReason(signal, snapshot, 3, undefined, 3000), /남은 시간 만료/);
assert.match(unknownReason(signal, snapshot, 13, evidence, 13000), /10초 경과/);
assert.match(unknownReason(unknown, { ...snapshot, signals: [] }, 8, evidence, 8000), /해당 방향 정보 없음/);
console.log('Unknown signal reason tests passed');
assert.equal(isInvalidSignalData(signal, { ...snapshot, fresh: false, data_age_seconds: 40 }), false);
assert.equal(isInvalidSignalData({ ...signal, remaining_seconds: 0 }, snapshot), false);
assert.equal(isInvalidSignalData({ ...unknown, raw_state: null }, snapshot), false);
assert.equal(isInvalidSignalData(signal, { ...snapshot, data_age_seconds: null }), true);
assert.equal(isInvalidSignalData(signal, { ...snapshot, data_age_seconds: -1 }), true);
assert.equal(isInvalidSignalData({ ...unknown, raw_state: 'unexpected' }, snapshot), true);
assert.equal(isInvalidSignalData(unknown, { ...snapshot, signals: [] }), false);
console.log('Invalid data classification tests passed');

assert.equal(nextPollMs({ ...snapshot, data_age_seconds: null }, 0), 7000);
assert.equal(nextPollMs({ ...snapshot, signals: [{ ...signal, raw_state: "unexpected", remaining_seconds: 90 }] }, 0), 7000);
const huge={id:'1',mock:false,fresh:true,data_age_seconds:0,max_age_seconds:30,signals:[{direction:'nt',status:'red',remaining_seconds:3500}]};
assert.equal(isInvalidSignalData(huge.signals[0],huge),true);
assert.equal(nextPollMs(huge,0),7000);
const rejected={...huge,signals:[{direction:'nt',status:'unknown',remaining_seconds:null,invalid_time:true}]};
assert.equal(isInvalidSignalData(rejected.signals[0],rejected),true);
assert.equal(nextPollMs(rejected,0),7000);

const oversizedRed={...rejected.signals[0],raw_state:'stop-And-Remain'};
assert.deepEqual(observedPhase(oversizedRed,rejected,1),{status:'red',remaining:null});
assert.equal(observedPhase(oversizedRed,rejected,31),null);
const permissive={...signal,raw_state:'permissive-Movement-Allowed',remaining_seconds:9,status:'permissive'};
assert.equal(isInvalidSignalData(permissive,snapshot),false);
assert.deepEqual(observedPhase({...permissive,remaining_seconds:null},snapshot,2),{status:'green',remaining:null});
assert.deepEqual(observedPhase(permissive,snapshot,2),{status:'green',remaining:7});

assert.equal(transitionColor(signal,snapshot,0,2999,2000),null);
assert.deepEqual(transitionColor(signal,snapshot,0,16000,2000),{status:'red',remaining:null});
assert.deepEqual(transitionColor({...signal,status:'red'},snapshot,0,3000),{status:'green',remaining:null});
assert.equal(transitionColor(signal,snapshot,0,30000,2000),null);
assert.equal(transitionColor({...signal,invalid_time:true},snapshot,0,3000,2000),null);
assert.deepEqual(transitionColor(permissive,snapshot,0,9000,8000),{status:'red',remaining:null});

import assert from 'node:assert/strict';
import {stationFromPlace, subwayEstimate} from '../mobile/src/subwayTiming.ts';

assert.equal(stationFromPlace('강남구청역 7호선'), '강남구청');
assert.equal(stationFromPlace('역삼역 2번 출구'), '역삼');
assert.equal(stationFromPlace('강남역점 카페'), null);
const now = 1000000;
const trains = [1180, 1420];
assert.deepEqual(subwayEstimate(trains, now, 100, 1), {next:180, wait:200, faster:180});
assert.equal(subwayEstimate(trains, now, 25, 1).faster, null);
assert.equal(subwayEstimate(trains, now, 1000, 1).wait, null);
assert.equal(subwayEstimate(trains, now, 0, null, 50).wait, 130);
assert.equal(subwayEstimate(trains, now, null, null).wait, null);
console.log('Station detection, boarding direction ETA, missed trains and platform access passed.');
assert.equal(stationFromPlace('신촌역 경의중앙선'), '신촌(경의중앙선)');
assert.equal(stationFromPlace('신촌역 2호선'), '신촌');

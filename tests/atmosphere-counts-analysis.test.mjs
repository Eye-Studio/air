import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAtmosphereCounts as analyze } from '../tools/candidates/atmosphere-counts-analysis.mjs';
import { ATMOSPHERE_COUNTER_NAMES as names } from '../tools/candidates/atmosphere-workload-counters.mjs';

const bitView = new Uint32Array(1), floatView = new Float32Array(bitView.buffer);
const bits = value => { floatView[0] = value; return bitView[0]; };
const clone = value => structuredClone(value);
function reports(count = 3) {
  const baseline = { status: 'PASS', errors: [], completionRecords: count, words: [] };
  const counted = { status: 'PASS', errors: [], completionRecords: count, words: [] };
  for (let ray = 0; ray < count; ray++) {
    const prefix = [bits(0.1 + ray), bits(0.2), bits(0.3), bits(0.4), bits(-1), bits(1), bits(0), 1150959616];
    baseline.words.push(...prefix);
    counted.words.push(...prefix, ...Array.from({ length: 16 }, (_, c) => bits(ray + c)));
  }
  return { baseline, counted };
}

test('valid reports aggregate labeled phase totals/min/max without interpreting timing', () => {
  const { baseline, counted } = reports(), value = analyze(baseline, counted);
  assert.equal(value.rays, 3); assert.equal(value.counterNames, names);
  for (let c = 0; c < 16; c++) {
    const phase = c < 8 ? value.camera : value.integral, name = names[c % 8];
    assert.equal(phase.totals[name], 3 * c + 3);
    assert.equal(phase.min[name], c); assert.equal(phase.max[name], c + 2);
    assert.ok(Object.isFrozen(phase));
    assert.ok(Object.isFrozen(phase.totals)); assert.ok(Object.isFrozen(phase.min)); assert.ok(Object.isFrozen(phase.max));
  }
  assert.ok(Object.isFrozen(value));
  assert.match(value.scope, /helper entry counts/); assert.match(value.scope, /Not .*timing or FPS/);
});

test('bad status/errors/completion counts and extents fail for either report', () => {
  for (const side of ['baseline', 'counted']) for (const mutate of [
    r => { r.status = 'FAIL'; }, r => { delete r.status; }, r => { r.errors = [0]; },
    r => { r.errors = null; }, r => { delete r.errors; }, r => { r.completionRecords = 0; },
    r => { r.completionRecords = -1; }, r => { r.completionRecords = 1.5; },
    r => { r.completionRecords = NaN; }, r => { r.completionRecords = Infinity; },
    r => { r.completionRecords = '3'; }, r => { r.words.pop(); }, r => { r.words.push(0); },
    r => { r.words = {}; }, r => { delete r.words; },
  ]) {
    const pair = reports(); mutate(pair[side]); assert.throws(() => analyze(pair.baseline, pair.counted));
  }
  assert.throws(() => analyze(reports(1).baseline, reports(2).counted), /counts differ/);
  assert.throws(() => analyze(null, reports().counted), TypeError);
});

test('all raw words must be dense uint32 data; completion markers are mandatory in both arms', () => {
  for (const side of ['baseline', 'counted']) {
    for (const value of [-1, 0x100000000, 1.5, NaN, Infinity, '0', undefined]) {
      const pair = reports(); pair[side].words[0] = value;
      assert.throws(() => analyze(pair.baseline, pair.counted), /uint32/);
    }
    const hole = reports(); delete hole[side].words[0];
    assert.throws(() => analyze(hole.baseline, hole.counted), /Own report data/);
    const marker = reports(); marker[side].words[7] = 0;
    assert.throws(() => analyze(marker.baseline, marker.counted), /marker/);
  }
});

test('original eight words compare raw bits, including signed zero and individual radiance ULP drift', () => {
  for (let word = 0; word < 7; word++) {
    const pair = reports(); pair.counted.words[24 + word] = (pair.counted.words[24 + word] ^ 1) >>> 0;
    assert.throws(() => analyze(pair.baseline, pair.counted), /original-word drift/);
  }
  const pair = reports(); pair.baseline.words[0] = 0; pair.counted.words[0] = 0x80000000;
  assert.throws(() => analyze(pair.baseline, pair.counted), /original-word drift/);
  pair.baseline.words[0] = 0x80000000;
  assert.equal(analyze(pair.baseline, pair.counted).rays, 3);
});

test('counter floats reject nonfinite, negative, fractional and >=2^24 values in both phases', () => {
  for (const counter of [0, 7, 8, 15]) for (const value of [NaN, Infinity, -Infinity, -1, -0.5, 0.5, 2 ** 24, 2 ** 25]) {
    const pair = reports(); pair.counted.words[8 + counter] = bits(value);
    assert.throws(() => analyze(pair.baseline, pair.counted), /helper-entry count/);
  }
  const pair = reports(1);
  for (let counter = 0; counter < 16; counter++) pair.counted.words[8 + counter] = bits(2 ** 24 - 1);
  const value = analyze(pair.baseline, pair.counted);
  assert.equal(value.camera.totals.bodyQueries, 2 ** 24 - 1);
  assert.equal(value.integral.totals.terrainHeightSamples, 2 ** 24 - 1);
});

test('inputs are not mutated and report accessors are never executed', () => {
  const pair = reports(), before = clone(pair);
  Object.freeze(pair.baseline.words); Object.freeze(pair.baseline.errors); Object.freeze(pair.baseline);
  Object.freeze(pair.counted.words); Object.freeze(pair.counted.errors); Object.freeze(pair.counted);
  analyze(pair.baseline, pair.counted); assert.deepEqual(pair, before);
  let reads = 0;
  const getter = reports();
  Object.defineProperty(getter.counted.words, '8', { get() { reads++; return 0; } });
  assert.throws(() => analyze(getter.baseline, getter.counted), /Own report data/);
  assert.equal(reads, 0);
});

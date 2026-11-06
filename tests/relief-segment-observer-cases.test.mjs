import test from 'node:test';
import assert from 'node:assert/strict';
import { createSegmentObserverCases, analyzeSegmentObserverReadback } from '../tools/relief-segment-observer-cases.mjs';

const cohort = () => ({ canRejectRay: false, results: Array.from({ length: 12 }, (_, index) => ({ index,
  ray: { origin: [0, 0, 0], direction: [1, 0, 0] }, expectedRoot: index < 8 ? -1 : 0.5,
  cover: { leaves: [{ interval: [0.1, 1.1], field: [1, 3], numericallyClear: true, reason: 'clear' },
    { interval: [1.1, 2], field: null, numericallyClear: false, reason: 'budget' }] },
})) });
function output(cases, field = 2) {
  const bytes = Buffer.from(new Uint32Array((cases.length + 4) * 4).fill(0x7fc0a111).buffer);
  cases.forEach((sample, index) => {
    sample.origin.map((v, lane) => Math.fround(v + sample.direction[lane] * sample.parameter))
      .forEach((v, lane) => bytes.writeFloatLE(v, index * 16 + lane * 4));
    bytes.writeFloatLE(field, index * 16 + 12);
  });
  return bytes;
}

test('cases retain ray inputs, pack exact 32B ABI, select F32 parameters inside leaves and skip budgets', () => {
  const original = cohort(), before = structuredClone(original), { cases, bytes } = createSegmentObserverCases(original);
  assert.deepEqual(original, before); assert.equal(cases.length, 64); assert.equal(bytes.length, 2048);
  assert.equal(cases.filter(s => s.kind === 'hit-root-control').length, 4);
  cases.forEach((sample, index) => {
    assert.equal(bytes.readFloatLE(index * 32 + 12), sample.parameter);
    assert.equal(bytes.readUInt32LE(index * 32 + 28), 0);
    assert.deepEqual([0, 4, 8].map(k => bytes.readFloatLE(index * 32 + k)), sample.origin);
    assert.deepEqual([16, 20, 24].map(k => bytes.readFloatLE(index * 32 + k)), sample.direction);
    if (sample.kind === 'leaf') assert.ok(sample.interval[0] <= sample.parameter && sample.parameter <= sample.interval[1]);
  });
  cases[0].origin[0] = 10; assert.equal(original.results[0].ray.origin[0], 0);
});

test('invalid cohorts, non-F32 rays, budget claims and intervals without selected F32 points reject', () => {
  for (const edit of [c => c.results.pop(), c => c.canRejectRay = true,
    c => c.results[0].ray.origin[0] = 0.1, c => c.results[0].ray.direction[0] = NaN,
    c => c.results[0].cover.leaves[1].numericallyClear = true,
    c => c.results[0].cover.leaves[0].interval = [0.1, 0.100000001],
    c => c.results[0].cover.leaves[0].field = [3, 1]]) {
    const c = cohort(); edit(c); assert.throws(() => createSegmentObserverCases(c));
  }
});

test('readback separates sampled containment, clearance and optional model error without certification', () => {
  const { cases } = createSegmentObserverCases(cohort()), data = output(cases);
  const r = analyzeSegmentObserverReadback(cases, data, { sample: () => ({ field: 1.75 }) });
  assert.equal(r.violations, 0); assert.equal(r.clearUnsafe, 0); assert.equal(r.clearSamples, 60);
  assert.equal(r.maximumPositionError, 0); assert.equal(r.maximumModelFieldError, 0.25);
  assert.equal(r.minimumClearMargin, 1.95);
  for (const key of ['canRejectRay', 'portableWgslCertificate', 'performanceAccepted', 'fullSceneAccepted']) assert.equal(r[key], false);
  assert.equal(analyzeSegmentObserverReadback(cases, data).maximumModelFieldError, null);
});

test('lower/upper violations and unsafe clear samples are reported, never silently padded away', () => {
  const { cases } = createSegmentObserverCases(cohort());
  const lower = analyzeSegmentObserverReadback(cases, output(cases, -0.25));
  assert.equal(lower.violations, 60); assert.equal(lower.clearUnsafe, 60);
  assert.equal(lower.maximumLowViolation, 1.25); assert.equal(lower.sampledBoundsContained, false);
  assert.equal(lower.sampledClearancePreserved, false); assert.equal(lower.worst.length, 16);
  const upper = analyzeSegmentObserverReadback(cases, output(cases, 4));
  assert.equal(upper.maximumHighViolation, 1); assert.equal(upper.clearUnsafe, 0);
});

test('wrong extents, nonfinite output, tail corruption and malformed metadata cannot poison summaries', () => {
  const { cases } = createSegmentObserverCases(cohort()), data = output(cases);
  assert.throws(() => analyzeSegmentObserverReadback(cases, data.subarray(0, -4)), /exact bounded/);
  const nan = Buffer.from(data); nan.writeUInt32LE(0x7fc0a111, 12);
  assert.throws(() => analyzeSegmentObserverReadback(cases, nan), /nonfinite/);
  const tail = Buffer.from(data); tail[tail.length - 1] ^= 1;
  assert.throws(() => analyzeSegmentObserverReadback(cases, tail), /tail poison/);
  for (const edit of [s => s.origin[0] = Infinity, s => s.parameter = -1, s => s.kind = 'unknown',
    s => s.fieldBound = [NaN, 1], s => s.interval = [2, 3], s => s.numericallyClear = 'true']) {
    const modified = structuredClone(cases); edit(modified[0]); assert.throws(() => analyzeSegmentObserverReadback(modified, data));
  }
  assert.throws(() => analyzeSegmentObserverReadback(cases, data, { sample: () => ({ field: NaN }) }), /numerical-model/);
});

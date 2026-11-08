import test from 'node:test';
import assert from 'node:assert/strict';
import { packOpticalTemporalSettings } from '../engine/render/optical-temporal-settings.mjs';
import { resolveOpticalTemporalReference as resolve } from '../tools/optical-temporal-reference.mjs';

function fixture(width = 1, height = 1) {
  const repeated = values => Float32Array.from({ length: width * height * 4 }, (_, i) => values[i % 4]);
  return { width, height, historyValid: true, sample: repeated([2, 4, 6, .375]), guide: repeated([5, 5, 2, 7]),
    normal: repeated([0, 0, 1, 0]), motion: repeated([0, 0, 1, 0]), reactive: repeated([0, 0, 0, 1]),
    prevMean: repeated([10, 20, 30, 3]), prevGuide: repeated([5, 5, 2, 7]),
    prevNormal: repeated([0, 0, 1, 0]), prevReactive: repeated([0, 0, 0, 1]) };
}
const close = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const cold = input => {
  const output = resolve(input); assert.deepEqual([...output.nextMean], [...input.sample.slice(0, 3), 1]); return output;
};

test('opposite tiny CoC signs reject without an F32 product-underflow test', () => {
  const input = fixture(); input.guide[2] = -1e-30; input.prevGuide[2] = 1e-30;
  assert.equal(Math.fround(input.guide[2] * input.prevGuide[2]), -0);
  cold(input);
});

test('settings are strict, fresh 32B packets with F32 tolerances and explicit reset policy', () => {
  const a = packOpticalTemporalSettings({ width: 3, height: 5, historyValid: true });
  assert.equal(a.byteLength, 32); assert.deepEqual([...new Uint32Array(a.buffer).slice(0, 4)], [3, 5, 64, 1]);
  close(new Float32Array(a.buffer)[6], .95);
  const b = packOpticalTemporalSettings({ width: 3, height: 5 }); assert.notEqual(a.buffer, b.buffer); assert.equal(new Uint32Array(b.buffer)[3], 0);
  for (const patch of [{ width: 0 }, { height: 16385 }, { width: 1.5 }, { maxHistory: 1 }, { maxHistory: 65 },
    { historyValid: 1 }, { depthAbsolute: 0 }, { depthAbsolute: .11 }, { depthRelative: -.1 },
    { normalCosine: .89 }, { normalCosine: 1.1 }, { cocTolerance: 1.1 }, { cocTolerance: NaN }])
    assert.throws(() => packOpticalTemporalSettings({ width: 1, height: 1, ...patch }));
});

test('static running average/count and capped rolling mean do not confuse sample alpha with count', () => {
  const input = fixture(), before = structuredClone(input);
  const first = resolve(input); assert.deepEqual([...first.nextMean], [8, 16, 24, 4]);
  assert.deepEqual(input, before); assert.notEqual(first.nextGuide.buffer, input.guide.buffer);
  input.maxHistory = 4; input.prevMean.set([8, 16, 24, 4]);
  const capped = resolve(input); assert.deepEqual([...capped.nextMean], [6.5, 13, 19.5, 4]);
  for (const alpha of [.625, -1, 123]) { input.sample[3] = alpha; assert.equal(resolve(input).nextMean[3], 4); }
  input.historyValid = false; cold(input);
});

test('four bilinear taps weight color by effective counts, not equally or by accepted-tap count', () => {
  const input = fixture(2, 2); input.motion.set([-.5, -.5, 1, 0], 0);
  for (let i = 0; i < 4; i++) input.prevMean.set([10 * (i + 1), 0, 0, 2 * i + 1], i * 4);
  const out = resolve(input); close(out.nextMean[0], (125 + 2) / 5); assert.equal(out.nextMean[3], 5);
  // Reject individual taps: two surviving taps still carry only their own weighted estimate.
  input.prevReactive[8] = 1; input.prevReactive[12] = 1;
  const partial = resolve(input); close(partial.nextMean[0], (17.5 * 2 + 2) / 3); assert.equal(partial.nextMean[3], 3);
});

test('motion repositions history and checks each tap/out-of-frame coverage without wrapping', () => {
  const input = fixture(3, 1); input.prevMean.set([20, 0, 0, 2], 0); input.prevMean.set([80, 0, 0, 2], 4);
  input.motion.set([1, 0, 1, 0], 4); const out = resolve(input);
  close(out.nextMean[4], 14); assert.equal(out.nextMean[7], 3);
  const edge = fixture(); edge.motion[0] = .5; assert.equal(resolve(edge).nextMean[3], 4, 'Exactly half coverage admitted');
  edge.motion[0] = .51; cold(edge); edge.motion[0] = 1e20; cold(edge);
});

test('expected previous depth, normal, identity and signed CoC reject history independently', () => {
  const moved = fixture(); moved.guide[0] = 10; moved.guide[1] = 5;
  assert.equal(resolve(moved).nextMean[3], 4, 'Compare against expected previous depth, not current depth');
  for (const mutate of [f => { f.prevGuide[0] = 5.1; }, f => { f.guide[1] = 0; },
    f => { f.prevNormal.set([1, 0, 0, 0]); }, f => { f.prevGuide[3] = 8; },
    f => { f.prevGuide[2] = -2; }, f => { f.prevGuide[2] = 2.6; },
    f => { f.prevGuide[0] = 0; f.prevGuide[3] = 0; }]) { const f = fixture(); mutate(f); cold(f); }
});

test('reactive/invalid motion is local; prior unsafe/nonfinite/invalid count never contributes', () => {
  for (const mutate of [f => { f.reactive[0] = 1; }, f => { f.reactive[0] = NaN; },
    f => { f.motion[2] = 0; }, f => { f.motion[3] = 1; }, f => { f.motion[0] = Infinity; }]) {
    const f = fixture(); mutate(f); assert.equal(cold(f).nextReactive[0], 1);
  }
  for (const mutate of [f => { f.prevReactive[0] = 1; }, f => { f.prevReactive[0] = NaN; },
    f => { f.prevMean[0] = NaN; }, f => { f.prevMean[3] = 0; }, f => { f.prevMean[3] = 65; }]) {
    const f = fixture(); mutate(f); assert.equal(cold(f).nextReactive[0], 0);
  }
  const f = fixture(2, 1); f.reactive[0] = 1; const out = resolve(f);
  assert.equal(out.nextMean[3], 1); assert.equal(out.nextMean[7], 4);
});

test('bad current samples/guides/normals zero outputs and mark unsafe; sky uses explicit motion only', () => {
  for (const mutate of [f => { f.sample[0] = NaN; }, f => { f.sample[3] = NaN; },
    f => { f.guide[0] = -1; }, f => { f.guide[3] = .5; }, f => { f.guide[3] = 2 ** 24; },
    f => { f.normal[2] = 0; }, f => { f.normal[3] = Infinity; }]) {
    const f = fixture(); mutate(f); const out = resolve(f);
    assert.deepEqual([...out.nextMean], [0, 0, 0, 0]); assert.deepEqual([...out.nextGuide], [0, 0, 0, 0]);
    assert.deepEqual([...out.nextNormal], [0, 0, 0, 0]); assert.equal(out.nextReactive[0], 1);
  }
  const sky = fixture(); sky.guide.set([0, 0, 2, 0]); sky.prevGuide.set([0, 0, 2, 0]); sky.normal.fill(0); sky.prevNormal.fill(0);
  assert.equal(resolve(sky).nextMean[3], 4, 'Sky accepts zero normal and caller-supplied translation-free zero motion');
  sky.prevGuide[3] = 1; cold(sky);
});

test('reference input extents/types are bounded and no mutable output aliases input storage', () => {
  for (const patch of [{ sample: new Float32Array(3) }, { motion: new Float64Array(4) },
    { prevMean: new Float32Array(new SharedArrayBuffer(16)) }, { width: 257, height: 256 }])
    assert.throws(() => resolve({ ...fixture(), ...patch }));
  const input = fixture(), out = resolve(input); out.nextGuide.fill(0); assert.equal(input.guide[0], 5);
});

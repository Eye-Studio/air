import test from 'node:test';
import assert from 'node:assert/strict';
import { planApertureLensState, packApertureLensStateFrame } from '../engine/render/aperture-lens-state-plan.mjs';

const input = () => ({ sourceSize: [32, 18], viewRect: [3, 2, 13, 9], primaryOwner: 'ray-aperture',
  lateRaster: false, primaryGeneration: 0, sampleIndex: 3, count: 16, seed: 0xffffffff, enabled: true });

test('Off is allocation-free null policy without requiring primary ownership', () => {
  assert.equal(planApertureLensState(), null);
  assert.equal(planApertureLensState({ enabled: false, primaryOwner: 'raster', lateRaster: true }), null);
  for (const enabled of [null, 0, 1, 'false', {}]) assert.throws(() => planApertureLensState({ enabled }), RangeError);
  assert.throws(() => packApertureLensStateFrame(null), RangeError);
});

test('enabled plan snapshots a deeply frozen zero-extra-target ownership contract', () => {
  const source = input(), before = structuredClone(source), plan = planApertureLensState(source);
  assert.deepEqual(source, before);
  assert.deepEqual(plan.sourceSize, source.sourceSize); assert.deepEqual(plan.viewRect, source.viewRect);
  assert.equal(plan.generation, 0); assert.equal(plan.generationNotGpuProof, true);
  assert.equal(plan.storageFormat, 'rgba16float'); assert.deepEqual(plan.lensChannels, [2, 3]);
  assert.equal(plan.additionalTextureBytes, 0);
  for (const key of ['requiresQuantizationBeforeTrace', 'requiresExclusivePrimaryOwnership', 'requiresImmutableOpticalFrame'])
    assert.equal(plan[key], true);
  for (const key of ['qualityAccepted', 'performanceAccepted', 'ordinaryAccepted']) assert.equal(plan[key], false);
  for (const value of [plan, plan.sourceSize, plan.viewRect, plan.lensChannels, plan.frame]) assert.ok(Object.isFrozen(value));
  source.sourceSize[0] = 1; source.viewRect[0] = 0; source.seed = 0;
  assert.deepEqual(plan.sourceSize, [32, 18]); assert.deepEqual(plan.viewRect, [3, 2, 13, 9]);
  assert.equal(plan.frame.seed, 0xffffffff);
  assert.throws(() => { plan.frame.count = 4; }, TypeError);
});

test('packet calls return independent 16B sequence snapshots', () => {
  const plan = planApertureLensState(input()), a = packApertureLensStateFrame(plan), b = packApertureLensStateFrame(plan);
  assert.equal(a.byteLength, 16); assert.deepEqual([...new Uint32Array(a.buffer)], [3, 16, 0xffffffff, 1]);
  assert.notEqual(a.buffer, b.buffer); a.fill(0);
  assert.deepEqual([...new Uint32Array(b.buffer)], [3, 16, 0xffffffff, 1]);
  assert.equal(plan.frame.sampleIndex, 3);
});

test('wrong or absent ownership and late raster never admit enabled plans', () => {
  for (const primaryOwner of [undefined, 'ray', 'raster', null, 1])
    assert.throws(() => planApertureLensState({ ...input(), primaryOwner }), RangeError);
  for (const lateRaster of [undefined, true, 0, null, 'false'])
    assert.throws(() => planApertureLensState({ ...input(), lateRaster }), RangeError);
});

test('dense bounded source and view validation includes odd eyes and exact edges', () => {
  assert.deepEqual(planApertureLensState({ ...input(), viewRect: [19, 9, 13, 9] }).viewRect, [19, 9, 13, 9]);
  for (const sourceSize of [[0, 18], [65536, 18], [32.5, 18], [32, Infinity], [, 18], new Uint32Array([32, 18])])
    assert.throws(() => planApertureLensState({ ...input(), sourceSize }), RangeError);
  for (const viewRect of [[20, 0, 13, 9], [0, 10, 13, 9], [-1, 0, 13, 9], [0, 0, 0, 9],
    [0, 0, 13, NaN], [0, 0, , 9], [0, 0, 13, 9, 1], new Uint32Array([0, 0, 13, 9])])
    assert.throws(() => planApertureLensState({ ...input(), viewRect }), RangeError);
});

test('generation and existing packet sequence validation fail closed', () => {
  assert.equal(planApertureLensState({ ...input(), primaryGeneration: Number.MAX_SAFE_INTEGER }).generation, Number.MAX_SAFE_INTEGER);
  for (const primaryGeneration of [undefined, -1, .5, Infinity, Number.MAX_SAFE_INTEGER + 1])
    assert.throws(() => planApertureLensState({ ...input(), primaryGeneration }), RangeError);
  for (const patch of [{ sampleIndex: -1 }, { sampleIndex: 16 }, { sampleIndex: undefined }, { count: 0 },
    { count: 5 }, { count: 4100 }, { seed: -1 }, { seed: 2 ** 32 }, { seed: .5 }])
    assert.throws(() => planApertureLensState({ ...input(), ...patch }), RangeError);
  const plan = planApertureLensState({ ...input(), sampleIndex: 4095, count: 4096, seed: undefined });
  assert.equal(plan.frame.seed, 0);
});

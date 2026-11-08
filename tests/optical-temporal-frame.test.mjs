import test from 'node:test';
import assert from 'node:assert/strict';
import { snapshotOpticalTemporalFrame as snapshot,
  opticalTemporalFramesCompatible as compatible } from '../engine/render/optical-temporal-frame.mjs';

const frame = (generation = 10) => ({ generation, viewId: 'mono', sceneEpoch: 1, opticsEpoch: 2,
  transportEpoch: 3, originEpoch: 4 });

test('snapshots are fresh frozen value copies and never mutate or alias caller state', () => {
  const input = frame(), before = { ...input }, a = snapshot(input), b = snapshot(input);
  assert.deepEqual(input, before); assert.deepEqual(a, input); assert.notEqual(a, b); assert.notEqual(a, input);
  assert.ok(Object.isFrozen(a)); input.generation = 99; input.viewId = 'right';
  assert.equal(a.generation, 10); assert.equal(a.viewId, 'mono');
  assert.throws(() => { a.sceneEpoch = 2; }, TypeError);
});

test('exact six own keys reject arrays, missing/inherited/symbol/unknown fields and sparse shapes', () => {
  for (const bad of [null, undefined, [], new Array(6), 'frame', 1, true,
    { ...frame(), cameraPose: 0 }, { ...frame(), [Symbol('extra')]: 0 }, Object.create(frame())])
    assert.throws(() => snapshot(bad), TypeError);
  for (const key of Object.keys(frame())) { const bad = frame(); delete bad[key]; assert.throws(() => snapshot(bad), TypeError); }
  const inherited = Object.create({ originEpoch: 4 }); Object.assign(inherited, frame()); delete inherited.originEpoch;
  assert.throws(() => snapshot(inherited), TypeError);
  const nonenumerable = frame(); Object.defineProperty(nonenumerable, 'extra', { value: 1 });
  assert.throws(() => snapshot(nonenumerable), TypeError);
});

test('numeric fields strictly admit uint32 epochs through 0xfffffffe only', () => {
  for (const key of ['generation', 'sceneEpoch', 'opticsEpoch', 'transportEpoch', 'originEpoch']) {
    for (const value of [0, 0xfffffffe]) assert.equal(snapshot({ ...frame(), [key]: value })[key], value);
    for (const value of [-1, .5, NaN, Infinity, -Infinity, 0xffffffff, 2 ** 32, '1', null, undefined, true, 1n])
      assert.throws(() => snapshot({ ...frame(), [key]: value }), RangeError);
  }
});

test('view IDs support Unicode and exact bounded string identity', () => {
  for (const viewId of ['left', 'правый глаз', 'x'.repeat(128)]) assert.equal(snapshot({ ...frame(), viewId }).viewId, viewId);
  for (const viewId of ['', 'x'.repeat(129), 1, null, undefined, [], new String('mono')])
    assert.throws(() => snapshot({ ...frame(), viewId }), TypeError);
  assert.equal(compatible(frame(), { ...frame(11), viewId: 'right' }), false);
});

test('compatibility requires consecutive generation and every view/epoch identity', () => {
  const prior = frame(), next = frame(11); assert.equal(compatible(prior, next), true);
  assert.equal(compatible(null, next), false);
  for (const generation of [0, 9, 10, 12, 0xfffffffe]) assert.equal(compatible(prior, frame(generation)), false);
  for (const key of ['sceneEpoch', 'opticsEpoch', 'transportEpoch', 'originEpoch'])
    assert.equal(compatible(prior, { ...next, [key]: next[key] + 1 }), false, key);
  assert.deepEqual(prior, frame()); assert.deepEqual(next, frame(11));
});

test('rollover cannot silently reconnect history and null history still validates current snapshot', () => {
  assert.equal(compatible(frame(0xfffffffd), frame(0xfffffffe)), true);
  assert.equal(compatible(frame(0xfffffffe), frame(0)), false);
  assert.throws(() => compatible(frame(0xfffffffe), frame(0xffffffff)), RangeError);
  assert.throws(() => compatible(null, {}), TypeError);
  assert.throws(() => compatible(undefined, frame()), TypeError);
  assert.throws(() => compatible({}, frame()), TypeError);
});

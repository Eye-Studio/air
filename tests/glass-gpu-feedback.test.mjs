import test from 'node:test';
import assert from 'node:assert/strict';
import { GLASS_FEEDBACK_BYTES, decodeGlassGpuFeedback } from '../engine/game/glass-gpu-feedback.mjs';

function packet() {
  const data = new ArrayBuffer(GLASS_FEEDBACK_BYTES);
  const floats = new Float32Array(data), words = new Uint32Array(data);
  floats.set([1, 1, 3, 3, 3, .5, 1, 0]);
  floats.set([.1, .2, .3, 0, 0, 0, 0, 1, 2, 1e-7, 0, 0], 8);
  words[22] = 27;
  return { data, floats, words };
}

test('feedback uses published field pose and compensated clock without mutating input', () => {
  const { data } = packet(), before = data.slice(0), feedback = decodeGlassGpuFeedback(data);
  assert.equal(feedback.position.x, Math.fround(.1));
  assert.deepEqual(feedback.orientation, { x: 0, y: 0, z: 0, w: 1 });
  assert.equal(feedback.clock, 2 + Math.fround(1e-7));
  assert.equal(feedback.nodeCount, 27);
  assert.deepEqual(data, before);
});

test('root rejection and reconstruction failure reject before accepting any pose', () => {
  for (const index of [20, 21]) {
    const p = packet(); p.words[index] = 0x80000000;
    assert.throws(() => decodeGlassGpuFeedback(p.data), /rejected/);
  }
  const p = packet(); p.words[22]--;
  assert.throws(() => decodeGlassGpuFeedback(p.data), /incomplete/);
});

test('rejected GPU updates retain immutable raw counters and prior header for diagnosis', () => {
  const p = packet();
  p.words.set([1, 0, 187868, 3], 21);
  const before = p.data.slice(0);
  let failure;
  assert.throws(() => decodeGlassGpuFeedback(p.data), error => {
    failure = error;
    assert.equal(error.rootFlags, 0);
    assert.deepEqual(error.surfaceStatus, [1, 0, 187868, 3]);
    assert.deepEqual(error.publishedHeader, Array.from(p.floats.slice(0, 8)));
    assert.match(error.message, /surfaceStatus=\[1,0,187868,3\]/);
    assert.ok(Object.isFrozen(error.surfaceStatus));
    assert.ok(Object.isFrozen(error.publishedHeader));
    return true;
  });
  assert.deepEqual(p.data, before);
  p.words[24] = 99;
  assert.equal(failure.surfaceStatus[3], 3);
});

test('empty initialization rollback cannot be mistaken for valid water', () => {
  assert.throws(() => decodeGlassGpuFeedback(new ArrayBuffer(GLASS_FEEDBACK_BYTES)), /header/);
  for (const [index, value] of [[0, 2], [1, 0], [2, 1025], [3, 2.5], [5, NaN], [5, 0], [6, 0], [7, 1]]) {
    const p = packet(); p.floats[index] = value;
    assert.throws(() => decodeGlassGpuFeedback(p.data), /header/);
  }
});

test('failed publication reports the GPU header and reconstruction counters without accepting it', () => {
  const data = new ArrayBuffer(GLASS_FEEDBACK_BYTES);
  const words = new Uint32Array(data);
  words.set([0, 2700, 187868, 0], 21);
  const before = data.slice(0);
  assert.throws(() => decodeGlassGpuFeedback(data), error => {
    assert.match(error.message, /expected model 1/);
    assert.match(error.message, /header=\[0,0,0,0,0,0,0,0\]/);
    assert.match(error.message, /surface=\[0,2700,187868,0\]/);
    return true;
  });
  assert.deepEqual(data, before);
});

test('pose metadata rejects malformed transforms and clock', () => {
  for (const [index, value] of [[8, Infinity], [8, 4097], [11, 1], [15, 0], [16, -1], [17, -3], [17, .001], [18, 1], [19, 1]]) {
    const p = packet(); p.floats[index] = value;
    assert.throws(() => decodeGlassGpuFeedback(p.data), /Invalid published/);
  }
  assert.throws(() => decodeGlassGpuFeedback(new ArrayBuffer(80)), /buffer/);
});

test('signed geometric feedback requires explicit model and bounded valid publication', () => {
  for (const iso of [-.001, 0, .001]) {
    const p = packet(); p.floats[0] = 2; p.floats[5] = iso;
    assert.throws(() => decodeGlassGpuFeedback(p.data), /header/);
    assert.equal(decodeGlassGpuFeedback(p.data, { expectedModel: 2 }).nodeCount, 27);
  }
  for (const [index, value] of [[0, 1], [2, 65], [5, Infinity], [5, 1e31], [16, 1e31]]) {
    const p = packet(); p.floats[0] = 2; p.floats[5] = 0; p.floats[index] = value;
    assert.throws(() => decodeGlassGpuFeedback(p.data, { expectedModel: 2 }));
  }
  const p = packet(); p.floats[0] = 2; p.floats.set([17, 17, 17], 2); p.words[22] = 4913;
  assert.throws(() => decodeGlassGpuFeedback(p.data, { expectedModel: 2 }), /header/);
  assert.throws(() => decodeGlassGpuFeedback(packet().data, { expectedModel: 3 }), /expected/);
});

test('large indexed geometric feedback requires explicit owner capacity', () => {
  const p = packet(); p.floats[0] = 2; p.floats[5] = 0;
  p.floats.set([31,31,31],2); p.words[22] = 29791;
  assert.throws(() => decodeGlassGpuFeedback(p.data,{expectedModel:2}),/header/);
  assert.equal(decodeGlassGpuFeedback(p.data,{expectedModel:2,geometricNodeCapacity:29791}).nodeCount,29791);
  for (const capacity of [29790,7,262145,NaN,1.5]) {
    assert.throws(() => decodeGlassGpuFeedback(p.data,{expectedModel:2,geometricNodeCapacity:capacity}));
  }
  p.words[22]--;
  assert.throws(() => decodeGlassGpuFeedback(p.data,{expectedModel:2,geometricNodeCapacity:29791}),/incomplete/);
});

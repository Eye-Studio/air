import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';

const source = readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8');
const coarseSize = 16 + 2160 * 1080;

function packet(value = 100) {
  const words = new Float32Array(coarseSize).fill(value);
  words.set([1, 1, 2160, 1080, -12000, 10000, 100, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  return words;
}

function setup(options = {}) {
  let observe = () => {}, fail = false;
  const allocations = [], writes = [];
  const scope = { window: {
    EngineTerrainGpuPacket: { CAPACITY_BYTES: 64, pack() {},
      packDisabled: () => new Float32Array(16), createUploadState: () => ({}) },
    EngineWaterGpuPacket: { CAPACITY_BYTES: 128, pack() {}, packDisabled: () => new Float32Array(32) },
  }, Float32Array, GPUBufferUsage: { STORAGE: 1, COPY_DST: 2 } };
  vm.runInNewContext(source, scope);
  const device = { createBuffer(options) {
    const buffer = { ...options, destroyed: 0, destroy() { this.destroyed++; } };
    allocations.push(buffer); return buffer;
  }, queue: { writeBuffer(buffer, offset, words) {
    observe(buffer, words);
    if (fail) { fail = false; throw Error('injected write failure'); }
    writes.push({ buffer, offset, words: Float32Array.prototype.slice.call(words) });
  } } };
  const owner = scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,
    { maxSpheres: 1, globalRelief: true, ...options });
  return { owner, allocations, writes,
    observe(fn) { observe = fn; }, failNext() { fail = true; } };
}

function capture(owner, expected) {
  const result = owner.captureGlobalReliefSource();
  assert.ok(Object.isFrozen(result));
  assert.equal(result.state, owner.getGlobalReliefState());
  assert.ok(Object.isFrozen(result.state));
  assert.equal(result.words.length, expected.length);
  assert.deepEqual(result.words, expected);
  return result;
}

test('capture is opt-in, initially absent, and allocates no source snapshot by default', () => {
  for (const options of [{}, { reliefSourceCapture: false }]) {
    const f = setup(options), { owner } = f, words = packet();
    // The mock GPU copies with the prototype, leaving this spy exclusive to owner copies.
    let copies = 0;
    words.slice = function (...args) { copies++; return Float32Array.prototype.slice.apply(this, args); };
    let writerCalls = 0;
    f.observe((buffer, input) => { assert.equal(input, words); writerCalls++; });
    assert.equal(owner.captureGlobalReliefSource(), null);
    owner.uploadGlobalRelief(words);
    const tx = owner.prepareGlobalRelief(words); tx.commit(); tx.dispose();
    assert.equal(owner.captureGlobalReliefSource(), null);
    assert.equal(copies, 0, 'unopted owners must not copy the source packet');
    assert.equal(writerCalls, 2);
    owner.dispose();
  }
  const { owner } = setup({ globalRelief: false, reliefSourceCapture: true });
  assert.equal(owner.captureGlobalReliefSource(), null);
  assert.throws(() => owner.uploadGlobalRelief(packet()), /GPU packet/);
  assert.equal(owner.captureGlobalReliefSource(), null);
  owner.dispose();
});

test('fine v1 retains the complete packet while v2 remains outside capture admission', () => {
  const { owner } = setup({ reliefSourceCapture: true });
  const descriptor = coarseSize + 602 * 602;
  const fine = new Float32Array(descriptor);
  fine.set(packet());
  fine.set([coarseSize, 602, 10, 10, .5, 10800], 9);
  fine[descriptor - 1] = 321;
  owner.uploadGlobalRelief(fine);
  capture(owner, fine);
  const dual = new Float32Array(descriptor + 7 + 602 * 602);
  dual.set(fine); dual[0] = 2; dual[15] = descriptor;
  dual.set([descriptor + 7, 602, 11, 11, .5, 10800, .5], descriptor);
  const tx = owner.prepareGlobalRelief(dual);
  capture(owner, fine);
  tx.commit(); assert.equal(owner.captureGlobalReliefSource(), null);
  tx.rollback(); capture(owner, fine); tx.dispose();
  owner.uploadGlobalRelief(dual);
  assert.equal(owner.captureGlobalReliefSource(), null);
  owner.dispose();
});

test('successful full upload captures before writes and both input and output remain defensive', () => {
  const f = setup({ reliefSourceCapture: true }), { owner } = f;
  assert.equal(owner.captureGlobalReliefSource(), null);
  const words = packet(), expected = words.slice();
  f.observe((buffer, input) => {
    assert.equal(owner.captureGlobalReliefSource(), null);
    assert.equal(owner.getGlobalReliefState().reason, 'write-pending');
    assert.notEqual(input, words);
    assert.notEqual(input.buffer, words.buffer);
    words[16] = 777;
  });
  owner.uploadGlobalRelief(words);
  words.fill(0);
  assert.deepEqual(f.writes.at(-1).words, expected);
  const first = capture(owner, expected), state = first.state;
  first.words.fill(-1);
  const second = capture(owner, expected);
  assert.notEqual(first.words, second.words);
  assert.equal(second.state, state);
  assert.equal(owner.updateGlobalReliefPointFrame(null), false);
  assert.equal(owner.getGlobalReliefState(), state);
  owner.dispose();
  assert.equal(owner.captureGlobalReliefSource(), null);
});

test('a snapshot invalidated during copying rejects before live invalidation or candidate allocation', () => {
  const f = setup({ reliefSourceCapture: true }), { owner } = f, good = packet();
  owner.uploadGlobalRelief(good);
  const state = owner.getGlobalReliefState();
  for (const method of ['uploadGlobalRelief', 'prepareGlobalRelief']) {
    const racing = packet();
    racing.every = function (predicate) {
      const valid = Float32Array.prototype.every.call(this, predicate);
      this[16] = NaN;
      return valid;
    };
    const allocations = f.allocations.length, writes = f.writes.length;
    assert.throws(() => owner[method](racing), /GPU packet/);
    assert.equal(owner.getGlobalReliefState(), state);
    assert.equal(f.allocations.length, allocations);
    assert.equal(f.writes.length, writes);
    capture(owner, good);
  }
  owner.dispose();
});

test('invalid uploads preserve capture; failed full writes invalidate until successful recovery', () => {
  const f = setup({ reliefSourceCapture: true }), { owner } = f, words = packet();
  owner.uploadGlobalRelief(words);
  const good = capture(owner, words).state;
  const invalid = words.slice(); invalid[6] = NaN;
  assert.throws(() => owner.uploadGlobalRelief(invalid), /GPU packet/);
  assert.equal(capture(owner, words).state, good);
  f.failNext();
  assert.throws(() => owner.uploadGlobalRelief(words), /write failure/);
  assert.equal(owner.captureGlobalReliefSource(), null);
  const failed = owner.getGlobalReliefState();
  assert.equal(failed.usable, false);
  const tx = owner.prepareGlobalRelief(words); tx.commit();
  capture(owner, words);
  tx.rollback();
  assert.equal(owner.captureGlobalReliefSource(), null);
  assert.ok(owner.getGlobalReliefState().revision > failed.revision);
  tx.dispose();
  owner.uploadGlobalRelief(words); capture(owner, words);
  owner.dispose();
});

test('prepare never publishes; commit and rollback bind defensive packets to fresh source epochs', () => {
  const f = setup({ reliefSourceCapture: true }), { owner } = f;
  const old = packet(100), next = packet(200), expected = next.slice();
  owner.uploadGlobalRelief(old);
  const previous = capture(owner, old).state, oldBuffer = owner.globalReliefBuffer;
  f.observe((buffer, input) => {
    assert.equal(capture(owner, old).state, previous);
    assert.notEqual(input, next);
    assert.notEqual(input.buffer, next.buffer);
    next[17] = 999;
  });
  const tx = owner.prepareGlobalRelief(next);
  next.fill(0);
  assert.deepEqual(f.writes.at(-1).words, expected);
  assert.equal(capture(owner, old).state, previous);
  assert.equal(owner.globalReliefBuffer, oldBuffer);
  tx.commit();
  const committed = capture(owner, expected).state;
  assert.ok(committed.revision > previous.revision);
  tx.rollback();
  const rolled = capture(owner, old).state;
  assert.notEqual(rolled, previous);
  assert.ok(rolled.revision > committed.revision);
  assert.equal(owner.globalReliefBuffer, oldBuffer);
  tx.commit(); capture(owner, expected);
  tx.dispose();
  assert.equal(oldBuffer.destroyed, 1);
  assert.throws(() => tx.rollback(), /closed/);
  f.observe(() => {});
  const abandoned = owner.prepareGlobalRelief(old); abandoned.dispose();
  capture(owner, expected);
  f.failNext();
  const state = owner.getGlobalReliefState();
  assert.throws(() => owner.prepareGlobalRelief(old), /write failure/);
  assert.equal(capture(owner, expected).state, state);
  assert.equal(f.allocations.at(-1).destroyed, 1);
  const pending = owner.prepareGlobalRelief(old);
  for (const buffer of f.allocations) buffer.destroy = () => {
    assert.equal(owner.captureGlobalReliefSource(), null);
  };
  owner.dispose();
  assert.throws(() => pending.commit(), /closed/);
  assert.throws(() => owner.uploadGlobalRelief(old), /unavailable/);
});

function point(parent, origin) {
  const bytes = new Uint8Array(100), view = new DataView(bytes.buffer);
  for (let i = 0; i < 25; i++) view.setFloat32(i * 4, 100 + i, true);
  const field = createPointHeightField(bytes, { width: 5, height: 5, origin,
    step: [1 / 2400, -1 / 3600], grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' }, { blendCells: 1 });
  return createPointRelief({ coverage: 'global', verticalCrs: 3855,
    sampleHeight: () => 100, gpuPacket: () => parent.slice() }, field, { radius: 6371000 });
}

test('v3/v4 full uploads, transactions and point-frame writes never expose a source capture', () => {
  const f = setup({ reliefSourceCapture: true }), { owner } = f, parent = packet();
  const single = point(parent, [37.5, 55.8]);
  const dual = composePointReliefCamera(single, point(parent, [9.5, 46.5]), { radius: 6371000 });
  for (const relief of [single, dual]) {
    owner.uploadGlobalRelief(parent);
    const previous = capture(owner, parent).state;
    const words = relief.gpuPacket(6371000), tx = owner.prepareGlobalRelief(words);
    assert.equal(capture(owner, parent).state, previous);
    tx.commit(); assert.equal(owner.captureGlobalReliefSource(), null);
    tx.rollback(); assert.ok(capture(owner, parent).state.revision > previous.revision);
    tx.dispose();
    owner.uploadGlobalRelief(words);
    assert.equal(owner.captureGlobalReliefSource(), null);
    const options = { radius: 6371000, bodyCenter: [0, 0, 0], renderOrigin: [1000, 2000, 3000] };
    const frames = relief.pointFrames ? relief.pointFrames(options) : relief.pointField.frame(options);
    owner.updateGlobalReliefPointFrame(frames);
    assert.equal(owner.captureGlobalReliefSource(), null);
    f.failNext(); frames[0] += 1;
    assert.throws(() => owner.updateGlobalReliefPointFrame(frames), /write failure/);
    assert.equal(owner.captureGlobalReliefSource(), null);
  }
  owner.dispose();
});

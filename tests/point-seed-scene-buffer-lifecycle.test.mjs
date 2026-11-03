import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { createLivePointSeedSource } from '../rhi/primary-point-seed-resource.mjs';

const host = readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8');
const descriptor = 16 + 2160 * 1080;
// The host validates the production parent dimensions; only the point grid is tiny.
function packet() {
  const p = new Float32Array(descriptor + 40 + 9);
  p.set([3, 1, 2160, 1080, 0, 0, 1]); p[15] = descriptor;
  p.set([1, 0, descriptor + 40, 1], descriptor);
  p.set([0, 0, 0, 6371000, 1, 0, 0, 3, 0, 1, 0, 3, 0, 0, 1, 1,
    1, 1, 1e5, -1e5, 0, 1, 0, 0, 0, 0, 0, 0, 1, 3855], descriptor + 4);
  p[descriptor + 36] = 1;
  return p;
}
const pointPacket = packet();
const parentPacket = pointPacket.slice(0, descriptor);
parentPacket[0] = 1; parentPacket[15] = 0;

function harness(options = {}) {
  const buffers = [], writes = [], sources = [];
  let fail = null;
  const failure = new Error('injected scene-buffer failure');
  const context = { window: {
    EngineTerrainGpuPacket: { CAPACITY_BYTES: 64, pack() {},
      packDisabled: () => new Float32Array(16), createUploadState: () => ({}) },
    EngineWaterGpuPacket: { CAPACITY_BYTES: 128, pack() {}, packDisabled: () => new Float32Array(32) },
  }, Float32Array, GPUBufferUsage: { STORAGE: 128, COPY_DST: 8 } };
  vm.runInNewContext(host, context);
  const device = {
    createBuffer(spec) {
      if (fail === 'allocation') throw failure;
      const b = { ...spec, destroyed: 0, destroy() { this.destroyed++; } };
      buffers.push(b); return b;
    },
    queue: { writeBuffer(buffer, offset, data) {
      if (fail === 'write') throw failure;
      writes.push({ buffer, offset, length: data.length });
    } },
  };
  const factory = p => {
    if (fail === 'factory') throw failure;
    if (p[0] !== 3) return null;
    const source = { closed: 0, close() { this.closed++; } };
    sources.push(source); return source;
  };
  const create = extra => context.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,
    { maxSpheres: 1, maxBoxes: 1, globalRelief: true, ...extra });
  const owner = create(options.defaultFactory ? {} : {
    pointSeedSourceFactory: options.factory ?? factory,
  });
  return { owner, buffers, writes, sources, create, failure, fail(value) { fail = value; } };
}

test('upload publishes only after write, retires replaced source, and copies/rebases the frame', () => {
  const h = harness(), p = pointPacket.slice();
  assert.equal(h.owner.getPointSeedSource(), null);
  h.owner.uploadGlobalRelief(p);
  const first = h.owner.getPointSeedSource(), buffer = h.owner.globalReliefBuffer;
  assert.equal(first.source, h.sources[0]);
  p[descriptor + 4] = 99;
  assert.equal(first.frame[0], 0);
  const rebased = first.frame.slice(); rebased[0] = 32;
  assert.equal(h.owner.updateGlobalReliefPointFrame(rebased), true);
  assert.equal(h.owner.getPointSeedSource().source, first.source);
  assert.equal(h.owner.getPointSeedSource().frame[0], 32);
  assert.equal(h.writes.at(-1).offset, (descriptor + 4) * 4);
  assert.equal(h.owner.updateGlobalReliefPointFrame(rebased), false);
  h.owner.uploadGlobalRelief(pointPacket);
  assert.equal(first.source.closed, 1);
  assert.equal(h.owner.getPointSeedSource().source, h.sources[1]);
  assert.equal(h.owner.globalReliefBuffer, buffer);
  h.owner.uploadGlobalRelief(parentPacket);
  assert.equal(h.sources[1].closed, 1);
  assert.equal(h.owner.getPointSeedSource(), null);
  h.owner.dispose();
  assert.ok(h.buffers.every(b => b.destroyed === 1));
});

test('transaction commit/rollback preserve source-buffer-frame pairing until disposal', () => {
  const h = harness(); h.owner.uploadGlobalRelief(pointPacket);
  const original = h.owner.getPointSeedSource(), previous = h.owner.globalReliefBuffer;
  const p = pointPacket.slice(); p[descriptor + 4] = 64;
  const tx = h.owner.prepareGlobalRelief(p), candidate = h.sources[1];
  assert.equal(h.owner.globalReliefBuffer, previous);
  assert.equal(h.owner.getPointSeedSource().source, original.source);
  tx.commit();
  assert.equal(h.owner.globalReliefBuffer, tx.buffer);
  assert.equal(h.owner.getPointSeedSource().source, candidate);
  assert.equal(h.owner.getPointSeedSource().frame[0], 64);
  assert.equal(original.source.closed, 0);
  tx.rollback();
  assert.equal(h.owner.globalReliefBuffer, previous);
  assert.equal(h.owner.getPointSeedSource().source, original.source);
  assert.equal(h.owner.getPointSeedSource().frame[0], 0);
  tx.commit(); tx.dispose(); tx.dispose();
  assert.equal(original.source.closed, 1);
  assert.equal(previous.destroyed, 1);
  assert.equal(candidate.closed, 0);
  assert.equal(tx.buffer.destroyed, 0);
  assert.throws(() => tx.commit(), /closed/);
  assert.throws(() => tx.rollback(), /closed/);
  h.owner.dispose();
  assert.equal(candidate.closed, 1);
  assert.ok(h.buffers.every(b => b.destroyed === 1));
});

for (const committed of [false, true]) test(`transaction disposal retires only the ${committed ? 'previous' : 'candidate'} side`, () => {
  const h = harness(); h.owner.uploadGlobalRelief(pointPacket);
  const first = h.sources[0], previous = h.owner.globalReliefBuffer;
  const tx = h.owner.prepareGlobalRelief(pointPacket), candidate = h.sources[1];
  if (committed) tx.commit();
  else { tx.commit(); tx.rollback(); }
  tx.dispose(); tx.dispose();
  assert.equal(first.closed, committed ? 1 : 0);
  assert.equal(candidate.closed, committed ? 0 : 1);
  assert.equal(previous.destroyed, committed ? 1 : 0);
  assert.equal(tx.buffer.destroyed, committed ? 0 : 1);
  assert.equal(h.owner.getPointSeedSource().source, committed ? candidate : first);
  // Disposed transactions release the reservation for the next publication.
  h.owner.uploadGlobalRelief(pointPacket);
  h.owner.dispose();
  assert.ok(h.sources.every(s => s.closed === 1));
  assert.ok(h.buffers.every(b => b.destroyed === 1));
});

for (const committed of [false, true]) test(`owner disposal closes both sides of a ${committed ? 'committed' : 'pending'} transaction`, () => {
  const h = harness(); h.owner.uploadGlobalRelief(pointPacket);
  const tx = h.owner.prepareGlobalRelief(pointPacket);
  if (committed) tx.commit();
  assert.throws(() => h.owner.uploadGlobalRelief(pointPacket), /unavailable/);
  assert.throws(() => h.owner.prepareGlobalRelief(pointPacket), /unavailable/);
  assert.throws(() => h.owner.updateGlobalReliefPointFrame(new Float32Array(32)), /unavailable/);
  h.owner.dispose(); tx.dispose();
  assert.equal(h.owner.getPointSeedSource(), null);
  assert.ok(h.sources.every(s => s.closed === 1));
  assert.ok(h.buffers.every(b => b.destroyed === 1));
  assert.throws(() => tx.commit(), /closed/);
  assert.throws(() => h.owner.uploadGlobalRelief(pointPacket), /unavailable/);
  assert.throws(() => h.owner.prepareGlobalRelief(pointPacket), /unavailable/);
});

for (const operation of ['uploadGlobalRelief', 'prepareGlobalRelief']) {
  for (const fault of operation === 'prepareGlobalRelief' ? ['factory', 'allocation', 'write'] : ['factory', 'write']) {
    test(`${operation} ${fault} failure preserves publication and cleans allocated candidates`, () => {
      const h = harness(); h.owner.uploadGlobalRelief(pointPacket);
      const original = h.owner.getPointSeedSource(), buffer = h.owner.globalReliefBuffer;
      const bufferCount = h.buffers.length, writeCount = h.writes.length;
      h.fail(fault);
      assert.throws(() => h.owner[operation](pointPacket), e => e === h.failure);
      assert.equal(h.owner.globalReliefBuffer, buffer);
      assert.equal(h.owner.getPointSeedSource().source, original.source);
      assert.equal(h.owner.getPointSeedSource().frame, original.frame);
      assert.equal(original.source.closed, 0);
      assert.equal(buffer.destroyed, 0);
      assert.equal(h.writes.length, writeCount);
      assert.ok(h.sources.slice(1).every(s => s.closed === 1));
      assert.ok(h.buffers.slice(bufferCount).every(b => b.destroyed === 1));
      h.fail(null);
      const tx = h.owner.prepareGlobalRelief(pointPacket); tx.commit(); tx.dispose();
      h.owner.dispose();
      assert.ok(h.sources.every(s => s.closed === 1));
      assert.ok(h.buffers.every(b => b.destroyed === 1));
    });
  }
}

test('validation precedes factory invocation and allocation', () => {
  const h = harness(), before = h.buffers.length;
  for (const operation of ['uploadGlobalRelief', 'prepareGlobalRelief'])
    assert.throws(() => h.owner[operation](new Float32Array(16)), /GPU packet/);
  assert.equal(h.sources.length, 0); assert.equal(h.buffers.length, before);
  h.owner.dispose();
});

for (const extra of [{ defaultFactory: true }, { factory: () => null }])
  test(`${extra.defaultFactory ? 'omitted default' : 'explicit null-returning'} factory keeps ordinary relief lifecycle`, () => {
    const h = harness(extra);
    h.owner.uploadGlobalRelief(pointPacket);
    assert.equal(h.owner.getPointSeedSource(), null);
    const old = h.owner.globalReliefBuffer;
    const tx = h.owner.prepareGlobalRelief(pointPacket);
    tx.commit(); assert.equal(h.owner.getPointSeedSource(), null);
    tx.rollback(); assert.equal(h.owner.globalReliefBuffer, old);
    tx.dispose();
    const next = h.owner.prepareGlobalRelief(parentPacket); next.commit(); next.dispose();
    assert.equal(h.owner.getPointSeedSource(), null);
    h.owner.dispose(); assert.ok(h.buffers.every(b => b.destroyed === 1));
    assert.throws(() => h.create({ pointSeedSourceFactory: 123 }), /factory/);
  });

test('real live source owner follows commit/rollback and closes only on retirement', () => {
  const h = harness({ factory: createLivePointSeedSource });
  h.owner.uploadGlobalRelief(pointPacket);
  const first = h.owner.getPointSeedSource().source;
  assert.equal(first.status().closed, false);
  const tx = h.owner.prepareGlobalRelief(pointPacket); tx.commit();
  const second = h.owner.getPointSeedSource().source;
  assert.notEqual(second, first); assert.equal(first.status().closed, false);
  tx.rollback(); tx.dispose();
  assert.equal(second.status().closed, true);
  assert.equal(first.status().closed, false);
  const next = h.owner.prepareGlobalRelief(pointPacket); next.commit(); next.dispose();
  assert.equal(first.status().closed, true);
  const last = h.owner.getPointSeedSource().source;
  h.owner.dispose(); assert.equal(last.status().closed, true);
});

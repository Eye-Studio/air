import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { assertFineParentTraceTrailer as admit, hasFineParentTraceHint as hint } from '../engine/terrain/fine-parent-trace-admission.mjs';
import { appendFineParentTraceBounds } from '../engine/terrain/fine-parent-trace-bounds.mjs';
import { assertSinglePointReliefPacket, assertPointPairReliefPacket, selectReliefSourceCapability } from '../engine/terrain/relief-source-capability.mjs';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';

const R = 6371000;
const overview = decodeGlobalRelief(encodeGlobalRelief(2160, 1080, new Float32Array(2160 * 1080).fill(100)));
const fine = createFineRelief(overview, [0, 1, 2, 3].map(i => encodeReliefTile({
  x: 35 + i % 2, y: 12 + Math.floor(i / 2),
  values: new Float32Array(TILE_SIZE ** 2).fill(110), northPole: 100, southPole: 100,
})), { x: 35, y: 12, radius: R });
function point(lon, value, width) {
  const values = new Float32Array(width * 7).fill(value);
  return createPointRelief(fine, createPointHeightField(new Uint8Array(values.buffer), {
    width, height: 7, origin: [lon, 23.01], step: [.001, -.001], grid: 'PixelIsPoint',
    dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres',
  }, { blendCells: 2 }), { radius: R });
}
const actor = point(0, 220, 9), camera = point(.008, 400, 11);
const legacy = [fine.gpuPacket(R), actor.gpuPacket(R),
  composePointReliefCamera(actor, camera, { radius: R, moatCells: 2 }).gpuPacket(R)];
const direct = appendFineParentTraceBounds(legacy[0], overview.gpuPacket(R), { radius: R });
const trailer = direct.subarray(direct[15]);
// Deterministic relocation of actual producer packets; representation adapter is coordinator-owned.
function relocate(p) {
  const d = p[15], q = new Float32Array(p.length + 16);
  q.set(p.subarray(0, d)); q.set(trailer, d); q.set(p.subarray(d), d + 16);
  q[15] = d + 16; q[d + 17] = d; q[d + 18] += 16;
  if (p[0] === 4) {
    const c = p[d + 37];
    q[d + 16 + 37] = c + 16; q[c + 17] = d; q[c + 18] += 16;
  }
  return q;
}
const extended = [direct, ...legacy.slice(1).map(relocate)];

function rhi(bridge = true) {
  const writes = [], allocations = [], disabled = new Float32Array(16);
  const scope = { window: {
    EngineTerrainGpuPacket: { CAPACITY_BYTES: 64, pack() {}, packDisabled: () => disabled, createUploadState: () => ({}) },
    EngineWaterGpuPacket: { CAPACITY_BYTES: 128, pack() {}, packDisabled: () => disabled },
    ...(bridge ? { EngineFineParentTraceBounds: { assertFineParentTraceTrailer: admit, hasFineParentTraceHint: hint } } : {}),
  }, Float32Array, GPUBufferUsage: { STORAGE: 1, COPY_DST: 2 } };
  vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-scene-buffers.js', import.meta.url), 'utf8'), scope);
  const owner = scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers({
    createBuffer(options) { allocations.push(options); return { ...options, destroy() {} }; },
    queue: { writeBuffer(...args) { writes.push(args); } },
  }, { maxSpheres: 1, globalRelief: true });
  return { owner, writes, allocations };
}

test('actual fine/single/pair packets and relocated extensions admit, without mutation', () => {
  const { owner, writes } = rhi();
  for (const p of [...legacy, ...extended]) {
    const before = p.slice();
    owner.validateGlobalReliefPacket(p); owner.uploadGlobalRelief(p);
    const tx = owner.prepareGlobalRelief(p); tx.commit(); tx.dispose();
    assert.deepEqual(p, before);
  }
  assert.equal(writes.length, 3 + 12);
  const result = admit(direct, { offset: direct[15] });
  assert.ok(Object.isFrozen(result));
  assert.equal(Object.values(result).some(ArrayBuffer.isView), false);
  for (const p of legacy) assert.equal(hint(p), false);
  for (const p of extended) assert.equal(hint(p), true);
  const dualHint = legacy[0].slice(); dualHint[0] = 2; dualHint[15] = 123;
  assert.equal(hint(dualHint), false);
  for (const p of extended.slice(1)) {
    const before = p.slice();
    assertPointPairReliefPacket(p);
    assert.equal(selectReliefSourceCapability(p, { pointPair: true }), 'point-pair-v3-v4');
    if (p[0] === 3) {
      assertSinglePointReliefPacket(p);
      assert.equal(selectReliefSourceCapability(p), 'single-point-v3');
    } else assert.equal(selectReliefSourceCapability(p, { adaptive: true }), 'point-pair-v3-v4');
    assert.deepEqual(p, before);
  }
});

test('missing bridge rejects extended uploads/preparations before GPU side effects, legacy unchanged', () => {
  const { owner, writes, allocations } = rhi(false);
  for (const p of legacy) owner.uploadGlobalRelief(p);
  const counts = [writes.length, allocations.length];
  for (const p of extended) {
    assert.throws(() => owner.uploadGlobalRelief(p));
    assert.throws(() => owner.prepareGlobalRelief(p));
  }
  assert.deepEqual([writes.length, allocations.length], counts);
});

test('relocated actor/camera rebases write only frame words and survive rollback to the extended generation', () => {
  const pair = composePointReliefCamera(actor, camera, { radius: R, moatCells: 2 });
  for (const [field, packet] of [[actor, extended[1]], [pair, extended[2]]]) {
    const { owner, writes } = rhi(); owner.uploadGlobalRelief(packet);
    const before = packet.slice(), first = packet[15];
    const expectedOffsets = [first + 4];
    if (packet[0] === 4) expectedOffsets.push(packet[first + 37] + 4);
    const frame = field.pointFrames({ bodyCenter: [0, 0, 0], renderOrigin: [1000, 2000, 3000] });
    const count = writes.length;
    assert.equal(owner.updateGlobalReliefPointFrame(frame), true);
    assert.deepEqual(writes.slice(count).map(row => [row[1], row[2].byteLength]),
      expectedOffsets.map(offset => [offset * 4, 128]));
    assert.equal(owner.updateGlobalReliefPointFrame(frame), false);
    const invalid = frame.slice(); invalid[invalid.length - 1] += 1;
    const written = writes.length;
    assert.throws(() => owner.updateGlobalReliefPointFrame(invalid), /point frame/);
    assert.equal(writes.length, written, 'Validate both frames before either write');
    const tx = owner.prepareGlobalRelief(overview.gpuPacket(R)); tx.commit(); tx.rollback(); tx.dispose();
    const next = frame.slice(); next[0] += 10;
    if (packet[0] === 4) next[32] += 10;
    const restored = writes.length;
    assert.equal(owner.updateGlobalReliefPointFrame(next), true);
    assert.deepEqual(writes.slice(restored).map(row => row[1]), expectedOffsets.map(offset => offset * 4));
    assert.deepEqual(packet, before, 'Source packet and metadata remain untouched by rebasing');
    owner.dispose();
  }
});

test('malformed metadata rejects in shared source and recursive RHI admission before GPU side effects', () => {
  const { owner, writes, allocations } = rhi();
  const counts = [writes.length, allocations.length];
  for (const p of extended) {
    const t = p[0] === 1 ? p[15] : p[p[15] + 1];
    const mutations = [[t, 0], [t + 1, 2], [t + 2, .5], [t + 2, p[6] + 1],
      [t + 3, 0], [t + 3, R * 2], [t + 7, 0], [t + 7, R * 2], [t + 14, 1], [t + 15, 1],
      ...Array.from({ length: 16 }, (_, i) => [t + i, NaN]),
      ...Array.from({ length: 6 }, (_, i) => [t + 2 + i, Infinity]),
      ...Array.from({ length: 6 }, (_, i) => [t + 8 + i, .123]), [11, 36], [12, 13], [16, Infinity]];
    if (p[0] === 1) mutations.push([15, t - 1], [15, 0]);
    else {
      const d = p[15];
      mutations.push([15, d - 1], [d + 1, t - 1], [d + 1, 0], [d + 2, d + 41], [d + 3, .5]);
      if (p[0] === 4) {
        const c = p[d + 37];
        mutations.push([d + 37, c - 16], [c + 1, 0], [c + 2, c + 41], [c + 4, Infinity]);
      }
    }
    for (const [index, value] of mutations) {
      const q = p.slice(); q[index] = value;
      assert.throws(() => owner.uploadGlobalRelief(q), `${p[0]}:${index}`);
      assert.throws(() => owner.prepareGlobalRelief(q), `${p[0]}:${index}`);
      if (p[0] !== 1) assert.throws(() => assertPointPairReliefPacket(q), `${p[0]}:${index}`);
    }
    for (const q of [p.subarray(0, p.length - 1), new Float32Array(p.length + 1)]) {
      if (q.length > p.length) q.set(p);
      assert.throws(() => owner.prepareGlobalRelief(q));
      if (p[0] !== 1) assert.throws(() => assertPointPairReliefPacket(q));
    }
  }
  assert.deepEqual([writes.length, allocations.length], counts);
});

test('exact trailer API extents and bound, nonzero-byteOffset views, and shared storage', () => {
  const t = direct[15], backing = new Float32Array(direct.length + 8);
  backing.set(direct, 4);
  assert.deepEqual(admit(backing.subarray(4, direct.length + 4), { offset: t }), admit(direct, { offset: t }));
  for (const options of [{ offset: t - 1 }, { offset: t + .5 }, { offset: t, limit: direct.length - 1 },
    { offset: t, limit: direct.length + 1 }, { offset: t, parentBound: NaN }, { offset: t, parentBound: 1 }]) {
    assert.throws(() => admit(direct, options));
  }
  if (typeof SharedArrayBuffer !== 'undefined') {
    const p = new Float32Array(new SharedArrayBuffer(direct.byteLength)); p.set(direct);
    assert.throws(() => admit(p, { offset: t }), TypeError);
  }
});

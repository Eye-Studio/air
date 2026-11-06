import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { prepareCapturedHeightHierarchies as prepare, snapshotCapturedRelief, composeCapturedSupport } from '../tools/captured-height-hierarchies.mjs';
import { composeHeightInterval } from '../tools/composed-height-interval.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';

const radius = 6371000;
function fixtures() {
  const base = decodeGlobalRelief(encodeGlobalRelief(4, 2, Float32Array.from([-10, -5, 0, 5, 0, 5, 10, 15])));
  const field = (lon, shift) => {
    const bytes = new Uint8Array(36), view = new DataView(bytes.buffer);
    for (let i = 0; i < 9; i++) view.setFloat32(i * 4, 100 + shift + i, true);
    return createPointHeightField(bytes, { width: 3, height: 3, grid: 'PixelIsPoint', dataType: 'float32-le',
      horizontalCrs: 4326, verticalCrs: 3855, units: 'metres', origin: [lon, 1], step: [.01, -.01] }, { blendCells: 1 });
  };
  const a = createPointRelief(base, field(0, 0), { radius }), c = createPointRelief(base, field(1, 10), { radius });
  return [a.gpuPacket(radius), composePointReliefCamera(a, c, { radius }).gpuPacket(radius)];
}

test('actual producer v3/v4 packets index all sources and preserve immutable frame/data generations', () => {
  for (const packet of fixtures()) {
    const snapshot = prepare(packet), range = snapshot.sources.actor.hierarchy.range({ x0: 0, x1: 2, y0: 0, y1: 2 });
    assert.equal(snapshot.version, packet[0]);
    assert.equal(snapshot.sources.coarse.hierarchy.stats.periodicX, true);
    assert.equal(range.minimum, 100); assert.equal(range.maximum, 108);
    assert.equal(snapshot.sources.actor.frame[28], 1);
    assert.equal(snapshot.mappingCertificate, false); assert.equal(snapshot.published, false);
    assert.equal(Boolean(snapshot.sources.camera), packet[0] === 4);
    assert.equal(snapshot.actorMoatCells, packet[0] === 4 ? 16 : null);
    assert.match(snapshot.logicalSha256, /^[0-9a-f]{64}$/);
    const frameValue = snapshot.sources.actor.frame[0]; packet.fill(0);
    assert.equal(snapshot.sources.actor.frame[0], frameValue);
    assert.equal(snapshot.sources.actor.hierarchy.sample(0, 0), 100);
    assert.ok(Object.isFrozen(snapshot.sources)); assert.ok(Object.isFrozen(snapshot.sources.actor.frame));
  }
});

test('allocation padding is not parsed as sources, never reused as hierarchy storage', () => {
  const packet = fixtures()[0], padded = new Float32Array(packet.length + 16);
  padded.set(packet); padded.fill(12345, packet.length);
  const ordinary = prepare(packet), snapshot = prepare(padded);
  assert.equal(snapshot.logicalFloats, packet.length); assert.equal(snapshot.allocationFloats, padded.length);
  assert.equal(snapshot.logicalSha256, ordinary.logicalSha256);
  assert.equal(snapshot.indexBytes, ordinary.indexBytes);
  assert.equal(padded.at(-1), 12345);
});

test('source range hierarchies feed complete additive composition, not a raw extrema union', () => {
  const snapshot = prepare(fixtures()[1]);
  const parent = [snapshot.sources.coarse.hierarchy.stats.minimum, snapshot.sources.coarse.hierarchy.stats.maximum];
  const actor = [100, 108], camera = [110, 118];
  const result = composeHeightInterval({ version: 4, parent, actor, camera,
    actorWeight: [1, 1], cameraWeight: [1, 1], actorMask: [1, 1] });
  assert.ok(result.f64[1] >= 236); assert.ok(result.f64[1] > Math.max(...parent, ...actor, ...camera));
  assert.equal(result.inferredExclusivity, false);
  const query = { coarse: { x0: 0, x1: 3, y0: 0, y1: 1 }, actor: { x0: 0, x1: 2, y0: 0, y1: 2 },
    camera: { x0: 0, x1: 2, y0: 0, y1: 2 }, actorWeight: [1, 1], cameraWeight: [1, 1], actorMask: [1, 1] };
  const composed = composeCapturedSupport(snapshot, query);
  assert.ok(composed.f64[1] >= 236); assert.equal(composed.logicalSha256, snapshot.logicalSha256);
  assert.equal(composed.mappingCertificate, false); assert.equal(composed.published, false);
  assert.ok(Object.isFrozen(composed.f64)); assert.ok(Object.isFrozen(composed.sourceRanges));
  assert.equal(composeCapturedSupport(snapshot, { ...query, actor: { x0: -1, x1: 1, y0: 0, y1: 1 } }), null);
  assert.throws(() => composeCapturedSupport({ ...snapshot }, query), /Owned snapshot/);
  assert.throws(() => composeCapturedSupport(snapshot, { ...query, actorMask: [2, 2] }));
  assert.throws(() => composeCapturedSupport(snapshot, { ...query, exclusivity: true }));
});

test('invalid/truncated descriptors, unsupported parent cohorts and shared input reject', () => {
  const packet = fixtures()[0];
  for (const mutate of [p => p[0] = 2, p => p[15] = NaN, p => p[p[15]] = 2, p => p[p[15] + 11] = 1026,
    p => p[p[15] + 40] = NaN]) {
    const p = packet.slice(); mutate(p); assert.throws(() => prepare(p));
  }
  assert.throws(() => prepare(packet.subarray(0, packet.length - 1)));
  assert.throws(() => prepare(new Float32Array(new SharedArrayBuffer(packet.byteLength))));
});

test('capture reader identifies exact bytes and rejects malformed framing or ambiguous resources', () => {
  const packet = fixtures()[0], payload = Buffer.alloc(packet.byteLength);
  packet.forEach((v, i) => payload.writeFloatLE(v, i * 4));
  const metadata = { schemaVersion: 1, kind: 'single-frame-specular-capture', inputs: [
    { id: 'group0:18', descriptor: { kind: 'buffer', offset: 0, size: payload.length }, parts: [{ offset: 0, byteLength: payload.length }] }] };
  const encode = meta => {
    const json = Buffer.from(JSON.stringify(meta)), header = Buffer.alloc(16);
    header.write('AIRSPC01'); header.writeUInt32LE(json.length, 8); header.writeUInt32LE(payload.length, 12);
    return Buffer.concat([header, json, payload]);
  };
  const bytes = encode(metadata), before = Buffer.from(bytes), result = snapshotCapturedRelief(bytes);
  assert.deepEqual(bytes, before); assert.equal(result.snapshot.logicalSha256, prepare(packet).logicalSha256);
  assert.match(result.captureSha256, /^[a-f0-9]{64}$/); assert.match(result.allocationSha256, /^[a-f0-9]{64}$/);
  for (const input of [Buffer.alloc(15), bytes.subarray(0, -1), Buffer.concat([bytes, Buffer.alloc(1)])]) assert.throws(() => snapshotCapturedRelief(input));
  for (const mutate of [m => m.inputs = {}, m => m.inputs.push(m.inputs[0]), m => m.inputs[0].parts[0].offset = 1,
    m => m.inputs[0].parts = null, m => m.inputs[0].descriptor.size = '10000', m => m.inputs[0].descriptor.size += 4]) {
    const m = structuredClone(metadata); mutate(m); assert.throws(() => snapshotCapturedRelief(encode(m)));
  }
});

test('actual fine-parent producer indexes the stitched grid and feeds the parent blend interval', () => {
  const base = decodeGlobalRelief(encodeGlobalRelief(4, 2, Float32Array.from([-10, -5, 0, 5, 0, 5, 10, 15])));
  const x = 35, y = 6, tiles = [0, 1, 2, 3].map(i => encodeReliefTile({ x: x + i % 2, y: y + Math.floor(i / 2),
    values: new Float32Array(TILE_SIZE * TILE_SIZE).fill(7), northPole: 0, southPole: 0 }));
  const fine = createFineRelief(base, tiles, { x, y, radius });
  const values = new Float32Array(9).fill(100), bytes = new Uint8Array(values.buffer);
  const field = createPointHeightField(bytes, { width: 3, height: 3, grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres', origin: [0, 1], step: [.01, -.01] }, { blendCells: 1 });
  const snapshot = prepare(createPointRelief(fine, field, { radius }).gpuPacket(radius));
  assert.equal(snapshot.sources.fine.width, 602); assert.equal(snapshot.sources.fine.hierarchy.stats.minimum, 7);
  const result = composeCapturedSupport(snapshot, { coarse: { x0: 0, x1: 3, y0: 0, y1: 1 },
    fine: { x0: 0, x1: 601, y0: 0, y1: 601 }, actor: { x0: 0, x1: 2, y0: 0, y1: 2 },
    fineWeight: [1, 1], actorWeight: [0, 0] });
  assert.ok(result.f64[0] <= 7 && result.f64[1] >= 7);
  assert.ok(result.f64[1] - result.f64[0] < 1e-9);
  assert.throws(() => composeCapturedSupport(snapshot, { coarse: {}, actor: {}, actorWeight: [0, 0] }), /Complete source/);
});

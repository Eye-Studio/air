import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { createFineRelief } from '../engine/terrain/fine-relief.mjs';
import { encodeReliefTile, TILE_SIZE } from '../engine/terrain/relief-tile.mjs';
import { createPointHeightField } from '../engine/terrain/point-height-field.mjs';
import { createPointRelief, composePointReliefCamera } from '../engine/terrain/point-relief.mjs';
import { composeReliefInterests } from '../engine/terrain/relief-interests.mjs';
import { snapshotMeshReliefSource as snapshot, restoreMeshReliefSource as restore } from '../engine/terrain/relief-mesh-source.mjs';

const radius = 6371000;
function global() {
  const values = Float32Array.from({ length: 32 }, (_, i) => (i % 8) * 3 - Math.floor(i / 8) * 5);
  return decodeGlobalRelief(encodeGlobalRelief(8, 4, values));
}
function tiles(x, y, height) {
  return [0, 1, 2, 3].map(i => encodeReliefTile({ x: (x + i % 2) % 72, y: y + Math.floor(i / 2),
    values: new Float32Array(TILE_SIZE ** 2).fill(height), northPole: 0, southPole: 0 }));
}
function fine(base, x = 71, y = 12, height = 150) {
  return createFineRelief(base, tiles(x, y, height), { x, y, radius });
}
function point({ camera = false } = {}) {
  const metadata = { width: 9, height: 9, grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326,
    verticalCrs: 3855, units: 'metres', origin: camera ? [-179.999876543219, 28.000123456781]
      : [179.999123456789, 27.999987654321], step: [.000123456789, -.0000987654321] };
  const bytes = new Uint8Array(9 * 9 * 4), view = new DataView(bytes.buffer);
  for (let y = 0; y < 9; y++) for (let x = 0; x < 9; x++) view.setFloat32((y * 9 + x) * 4,
    (camera ? 240 : 120) + x * .25 - y * .5, true);
  return { bytes, metadata, field: createPointHeightField(bytes, metadata, { blendCells: 2 }) };
}
const witnesses = [[90, 0], [90, 133], [-90, -180], [-89.999, 179.999], [89.999, -179.999],
  [0, -180], [0, 180], [0, 540], [29.999, 175.001], [29.75, 175.25], [28, 179.9995],
  [27.9995, -179.9998], [27.9999, 179.99925], [27.9996, 179.9997], [27.999, -179.9989],
  [39.75, -159.75], [35, -155], [30.001, 179.99], [20.001, 180.25]];
function exactRoundTrip(field, version) {
  const exported = snapshot(field, { radius }), clone = structuredClone(exported);
  assert.deepEqual(clone, exported);
  const restored = restore(clone, { radius });
  assert.ok(Object.isFrozen(restored));
  assert.equal(restored.gpuPacket(radius)[0], version);
  assert.deepEqual(restored.gpuPacket(radius), field.gpuPacket(radius));
  for (const [lat, lon] of witnesses) assert.equal(restored.sampleHeight(lat, lon), field.sampleHeight(lat, lon), `${lat},${lon}`);
  const frame = { bodyCenter: [1e12, -1e12, 1e12], renderOrigin: [1e12 + .125, -1e12 - .25, 1e12 + .5] };
  assert.deepEqual(restored.gpuPacket(radius, frame), field.gpuPacket(radius, frame));
  assert.deepEqual(snapshot(restored, { radius }), exported);
  return { exported, restored };
}

test('global v1 retains encoded f32 bytes and exact f64 polar/seam sampling', () => {
  const field = global(), { exported } = exactRoundTrip(field, 1);
  assert.equal(exported.radius, radius);
  assert.deepEqual(exported.source.bytes, encodeGlobalRelief(8, 4, Float32Array.from({ length: 32 }, (_, i) => (i % 8) * 3 - Math.floor(i / 8) * 5)));
  assert.equal(field.sampleHeight(90, 0), field.sampleHeight(90, 170));
  assert.equal(field.sampleHeight(0, -180), field.sampleHeight(0, 180));
  assert.equal(restore(exported).sampleHeight(0, 0), field.sampleHeight(0, 0));
});

test('fine v1 snapshots own all four original tiles, base and exact blend metadata', () => {
  const base = global(), originalTiles = tiles(71, 12, 150);
  const field = createFineRelief(base, originalTiles, { x: 71, y: 12, radius });
  const before = originalTiles.map(tile => tile.slice());
  originalTiles.forEach(tile => tile.fill(0));
  const { exported } = exactRoundTrip(field, 1);
  assert.equal(exported.source.kind, 'fine');
  assert.deepEqual(exported.source.tiles, before);
  assert.deepEqual(field.detail, { x: 71, y: 12, size: 602, blendDegrees: .5 });
  assert.notEqual(field.sampleHeight(29.75, 175.25), base.sampleHeight(29.75, 175.25));
});

test('dual fine v2 restores actor/camera windows, seam overlap and parent blend with canonical composer', () => {
  const base = global(), actor = fine(base), camera = fine(base, 4, 10, 250);
  const field = composeReliefInterests(base, actor, camera, { radius });
  const { exported, restored } = exactRoundTrip(field, 2);
  assert.equal(exported.source.kind, 'interests');
  assert.deepEqual(restored.detail, field.detail); assert.deepEqual(restored.cameraDetail, field.cameraDetail);
  assert.equal(restored.sampleHeight(35, -155), camera.sampleHeight(35, -155));
  const overlap = composeReliefInterests(base, actor, fine(base, 0, 12, 190), { radius });
  exactRoundTrip(overlap, 2);
});

test('point v3 preserves original f64 origin/step and owned sample bytes, never derives center from GPU frame', () => {
  const { field: pointField, bytes, metadata } = point();
  const originalMetadata = structuredClone(metadata), originalBytes = bytes.slice();
  const field = createPointRelief(fine(global()), pointField, { radius });
  metadata.origin.fill(0); metadata.step.fill(1); bytes.fill(0);
  const { exported, restored } = exactRoundTrip(field, 3);
  assert.deepEqual(exported.source.field.metadata, originalMetadata);
  assert.deepEqual(exported.source.field.bytes, originalBytes);
  assert.deepEqual(restored.pointField.center, pointField.center);
  assert.notEqual(pointField.center[0], Math.fround(pointField.center[0]));
  for (const [lat, lon] of witnesses) {
    assert.deepEqual(restored.pointField.coordinate(lat, lon), pointField.coordinate(lat, lon));
    assert.deepEqual(restored.pointField.sample(lat, lon), pointField.sample(lat, lon));
  }
});

test('point camera v4 stores one composed parent plus exact actor/camera fields and moat', () => {
  const overview = global(), parent = composeReliefInterests(overview, fine(overview), fine(overview, 4, 10, 250), { radius });
  const actor = createPointRelief(parent, point().field, { radius });
  const camera = createPointRelief(parent, point({ camera: true }).field, { radius });
  const field = composePointReliefCamera(actor, camera, { radius, moatCells: 3 });
  const { exported, restored } = exactRoundTrip(field, 4);
  assert.equal(exported.source.kind, 'point-camera'); assert.equal(exported.source.moatCells, 3);
  assert.equal(exported.source.parent.kind, 'interests');
  assert.deepEqual(restored.pointField.center, actor.pointField.center);
  assert.deepEqual(restored.cameraPointField.center, camera.pointField.center);
  for (let y = -5; y <= 14; y += .5) {
    const lat = actor.pointField.center[1] + (y - 4) * actor.pointField.step[1];
    const lon = actor.pointField.center[0] + (y - 4) * actor.pointField.step[0];
    assert.equal(restored.sampleHeight(lat, lon), field.sampleHeight(lat, lon), 'point edge/moat blend');
  }
});

test('recursive point/fine interest composition retains exact samples and packets', () => {
  const overview = global(), actor = createPointRelief(fine(overview), point().field, { radius });
  const camera = createPointRelief(fine(overview, 4, 10, 250), point({ camera: true }).field, { radius });
  const field = composeReliefInterests(overview, actor, camera, { radius });
  const { restored } = exactRoundTrip(field, 4);
  assert.equal(typeof restored.traceFieldForBall, 'function');
  for (const origin of [{ x: radius * 4, y: 0, z: 0 }, { x: 0, y: radius * 4, z: 0 }]) {
    assert.deepEqual(restored.traceFieldForBall(origin, 1).gpuPacket(radius), field.traceFieldForBall(origin, 1).gpuPacket(radius));
  }
});

test('snapshot and restore isolate every mutable byte/metadata branch from caller changes', () => {
  const field = createPointRelief(fine(global()), point().field, { radius });
  const expectedPacket = field.gpuPacket(radius), original = snapshot(field, { radius });
  const restored = restore(original, { radius });
  original.source.field.bytes.fill(0); original.source.field.metadata.origin.fill(0);
  original.source.parent.tiles[0].fill(0); original.source.parent.base.bytes.fill(0);
  assert.deepEqual(restored.gpuPacket(radius), expectedPacket);
  assert.deepEqual(field.gpuPacket(radius), expectedPacket);
  const fresh = snapshot(field, { radius });
  const again = snapshot(field, { radius }); fresh.source.field.bytes.fill(0);
  assert.notDeepEqual(fresh.source.field.bytes, again.source.field.bytes);
  assert.deepEqual(restore(again).gpuPacket(radius), expectedPacket);
});

test('Node Buffer inputs cannot alias retained fine tiles or point source bytes through slice', () => {
  const tileBuffers = tiles(71, 12, 150).map(bytes => Buffer.from(bytes));
  const parent = createFineRelief(global(), tileBuffers, { x: 71, y: 12, radius });
  const p = point(), pointBuffer = Buffer.from(p.bytes);
  const field = createPointHeightField(pointBuffer, p.metadata, { blendCells: 2 });
  const relief = createPointRelief(parent, field, { radius });
  const expected = relief.gpuPacket(radius);
  tileBuffers.forEach(bytes => bytes.fill(0)); pointBuffer.fill(0);
  assert.deepEqual(restore(snapshot(relief, { radius })).gpuPacket(radius), expected);
});

test('radius identity, source types, malformed schemas and damaged payloads reject', () => {
  const field = fine(global()), good = snapshot(field, { radius });
  for (const r of [undefined, 0, NaN, Infinity, '6371000']) assert.throws(() => snapshot(field, { radius: r }), /radius/);
  assert.throws(() => snapshot(field, { radius: radius + 1 }), /radius identity/);
  assert.throws(() => restore(good, { radius: radius + 1 }), /identity/);
  assert.throws(() => restore(good, { radius: null }), /radius/);
  assert.throws(() => snapshot({ coverage: 'global', verticalCrs: 3855, sampleHeight() {} }, { radius }), /Canonical/);
  for (const mutate of [s => s.schema = 2, s => s.kind = 'other', s => s.extra = 1,
    s => s.source.kind = 'unknown', s => s.source.radius++, s => s.source.tiles.pop(),
    s => s.source.tiles[0] = new Uint8Array(1), s => s.source.base.bytes[0] = 0,
    s => s.source.x = 72, s => s.source.base = null]) {
    const changed = structuredClone(good); mutate(changed); assert.throws(() => restore(changed));
  }
  const pointSource = snapshot(createPointRelief(global(), point().field, { radius }), { radius });
  for (const mutate of [s => s.source.field.metadata.step[0] = 0, s => s.source.field.metadata.origin[0] = Infinity,
    s => s.source.field.bytes = new Uint8Array(1), s => s.source.field.blendCells = 100,
    s => s.source.field.metadata.verticalCrs = 0]) {
    const changed = structuredClone(pointSource); mutate(changed); assert.throws(() => restore(changed));
  }
});

test('shared storage, accessors, cyclic/deep/oversized trees fail before publication', () => {
  const good = snapshot(global(), { radius });
  if (typeof SharedArrayBuffer !== 'undefined') {
    const bytes = new Uint8Array(new SharedArrayBuffer(good.source.bytes.byteLength)); bytes.set(good.source.bytes);
    assert.throws(() => restore({ ...good, source: { kind: 'global', bytes } }), /shared storage/);
    assert.throws(() => decodeGlobalRelief(bytes), /shared storage/);
    const p = point(), shared = new Uint8Array(new SharedArrayBuffer(p.bytes.length)); shared.set(p.bytes);
    assert.throws(() => createPointHeightField(shared, p.metadata, { blendCells: 2 }));
  }
  let read = false;
  const accessor = { ...good, get source() { read = true; return good.source; } };
  assert.throws(() => restore(accessor), /data properties/); assert.equal(read, false);
  const radiusAccessor = { ...good, get radius() { read = true; return radius; } };
  assert.throws(() => restore(radiusAccessor), /data properties/); assert.equal(read, false);
  const cyclic = { kind: 'point', radius, field: point().field.snapshotMeshSource() }; cyclic.parent = cyclic;
  assert.throws(() => restore({ ...good, source: cyclic }), /depth\/tree budget/);
  let deep = good.source;
  for (let i = 0; i < 18; i++) deep = { kind: 'fine', radius, x: 0, y: 1, base: deep, tiles: new Array(4).fill(new Uint8Array(1)) };
  assert.throws(() => restore({ ...good, source: deep }), /depth\/tree budget/);
  let broad = good.source;
  for (let i = 0; i < 5; i++) broad = { kind: 'interests', radius, overview: broad, primary: broad, camera: broad };
  assert.throws(() => restore({ ...good, source: broad }), /depth\/tree budget/);
  assert.throws(() => restore({ ...good, source: { kind: 'global', bytes: new Uint8Array(64 * 1024 * 1024) } }), /payload budget/);
});

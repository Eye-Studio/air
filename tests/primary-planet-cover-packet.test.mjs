import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeGlobalRelief, decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { snapshotMeshReliefSource } from '../engine/terrain/relief-mesh-source.mjs';
import { prepareGeographicSectorHeightBounds } from '../engine/terrain/geographic-sector-height-bounds.mjs';
import { createOwnedPrimaryPlanetCover, createPlanetScreenErrorCover } from '../engine/terrain/planet-screen-error-cover.mjs';
import { packPrimaryPlanetCover, restorePrimaryPlanetCover } from '../engine/terrain/primary-planet-cover-packet.mjs';
import { createPlanetMeshRayScene, restorePlanetMeshRayScene } from '../engine/terrain/planet-mesh-ray-scene.mjs';

const radius = 6371000, generation = 'primary-packet-flat-v1';
const views = [{ position: { x: 0, y: 0, z: radius + 200000 },
  forward: { x: 0, y: 0, z: -1 }, width: 1280, height: 720, verticalFovDegrees: 60 }];
const relief = decodeGlobalRelief(encodeGlobalRelief(4, 2, new Float32Array(8)));
const source = prepareGeographicSectorHeightBounds({
  snapshot: snapshotMeshReliefSource(relief, { radius }), generation,
});
const options = { source, views, cells: 16, maxLeaves: 512, pixelError: .75 };
const cover = createOwnedPrimaryPlanetCover(options);
const packet = packPrimaryPlanetCover(cover);
const fields = ['positions', 'bodyHigh', 'bodyLow', 'indices'];
const expected = { generation, radius, views, cells: 16, pixelError: .75, maxLeaves: 512 };
const fresh = () => structuredClone(packet);

test('primary covers cannot become universal shadow/reflection ray scenes', () => {
  for (const primary of [cover, restorePrimaryPlanetCover(fresh(), expected)]) {
    assert.throws(() => createPlanetMeshRayScene(primary), /Primary-only/);
    assert.throws(() => restorePlanetMeshRayScene(primary), /packet/);
  }
});

function compare(restored, coverToCompare = cover) {
  const cover = coverToCompare;
  for (const key of ['generation', 'radius', 'gpuAdmitted', 'visibilityCertified', 'normalsCertified']) {
    assert.equal(restored[key], cover[key], key);
  }
  for (const key of ['cells', 'views', 'pixelError', 'maximumPixelError']) {
    assert.deepEqual(restored[key], cover.screenError[key], key);
  }
  assert.deepEqual(restored.plan, cover.plan);
  assert.equal(restored.meshes.length, cover.meshes.length);
  let bytes = 0;
  for (let i = 0; i < cover.meshes.length; i++) {
    const actual = restored.meshes[i], original = cover.meshes[i];
    assert.deepEqual(actual.cell, cover.plan.cells[i]);
    assert.deepEqual(actual.anchor, original.anchor);
    assert.equal(actual.generation, original.generation);
    assert.equal(restored.screenError.assessments[i].positionErrorMeters,
      cover.screenError.assessments[i].positionErrorMeters);
    for (const field of fields) {
      assert.equal(actual[field].constructor, original[field].constructor);
      assert.deepEqual(actual[field], original[field], `mesh ${i} ${field}`);
      bytes += original[field].byteLength;
    }
  }
  assert.equal(restored.payloadBytes, bytes);
}

test('real owned cover preserves every transported array, cell, view and primary flag', () => {
  assert.ok(cover.meshes.length > 6 && cover.meshes.length <= 512);
  assert.ok(cover.screenError.maximumPixelError <= .75);
  assert.ok(cover.plan.cells.some(c => Object.values(c.edgeRefinement).some(Boolean)));
  assert.deepEqual(Object.keys(packet.streams), fields);
  assert.equal(new Set(fields.map(f => packet.streams[f].buffer)).size, 4);
  compare(restorePrimaryPlanetCover(packet, expected));
});

test('structuredClone transfers exactly four buffers and detaches both successive senders', () => {
  const producer = fresh();
  const buffers = fields.map(f => producer.streams[f].buffer);
  const receiver = structuredClone(producer, { transfer: buffers });
  buffers.forEach(b => assert.equal(b.byteLength, 0));
  fields.forEach(f => assert.equal(producer.streams[f].length, 0));
  assert.throws(() => restorePrimaryPlanetCover(producer));
  compare(restorePrimaryPlanetCover(receiver, expected));
  const receivedBuffers = fields.map(f => receiver.streams[f].buffer);
  const returned = structuredClone(receiver, { transfer: receivedBuffers });
  receivedBuffers.forEach(b => assert.equal(b.byteLength, 0));
  fields.forEach(f => assert.equal(receiver.streams[f].length, 0));
  assert.throws(() => restorePrimaryPlanetCover(receiver));
  compare(restorePrimaryPlanetCover(returned, expected));
  assert.ok(cover.meshes.every(m => fields.every(f => m[f].byteLength > 0)));
});

for (const [label, demand] of [
  ['generation', { generation: 'other' }], ['radius', { radius: radius + 1 }],
  ['cells', { cells: 32 }], ['pixel budget', { pixelError: .5 }],
  ['leaf limit', { maxLeaves: cover.meshes.length - 1 }],
  ['view position', { views: [{ ...views[0], position: { ...views[0].position, x: 1 } }] }],
  ['view resolution', { views: [{ ...views[0], width: 640 }] }],
  ['view direction', { views: [{ ...views[0], forward: { x: 1, y: 0, z: -1 } }] }],
  ['view fov', { views: [{ ...views[0], verticalFovDegrees: 61 }] }],
]) test(`rejects mismatched receiver ${label}`, () => {
  assert.throws(() => restorePrimaryPlanetCover(fresh(), { ...expected, ...demand }), /demand mismatch/);
});

const corruptions = [
  ['schema', p => { p.schema = 2; }],
  ['legacy ray kind', p => { p.kind = 'air-mesh-scene'; }],
  ['blank generation', p => { p.generation = ''; }],
  ['plan generation', p => { p.plan.generation = 'other'; }],
  ['radius', p => { p.radius = Infinity; }],
  ['cells domain', p => { p.cells = 3; }],
  ['pixel limit', p => { p.pixelError = 33; }],
  ['maximum pixel error', p => { p.maximumPixelError = p.pixelError + 1; }],
  ['empty views', p => { p.views = []; }],
  ['nonfinite view', p => { p.views[0].position.x = NaN; }],
  ['invalid viewport', p => { p.views[0].width = 0; }],
  ['missing mesh', p => { p.meshes.pop(); }],
  ['cell address', p => { p.plan.cells[0].face = 'invalid'; }],
  ['cell ordering', p => { p.plan.cells.reverse(); }],
  ['edge topology', p => { p.plan.cells[0].edgeRefinement.minU = !p.plan.cells[0].edgeRefinement.minU; }],
  ['position offset', p => { p.meshes[1].positionOffset++; }],
  ['index offset', p => { p.meshes[1].indexOffset++; }],
  ['position range', p => { p.meshes[0].positionCount = 3; }],
  ['index range', p => { p.meshes[0].indexCount = 4; }],
  ['nonfinite anchor', p => { p.meshes[0].anchor.x = Infinity; }],
  ['nonfinite assessment', p => { p.meshes[0].positionErrorMeters = NaN; }],
  ['negative assessment', p => { p.meshes[0].positionErrorMeters = -1; }],
  ['out of range index', p => { p.streams.indices[0] = p.meshes[0].positionCount / 3; }],
  ['wrong stream type', p => { p.streams.positions = new Uint32Array(p.streams.positions.length); }],
  ['short body stream', p => { p.streams.bodyLow = p.streams.bodyLow.slice(3); }],
  ['trailing indices', p => { p.streams.indices = new Uint32Array([...p.streams.indices, 0]); }],
  ['trailing positions', p => { for (const f of fields.slice(0, 3)) p.streams[f] = new Float32Array([...p.streams[f], 0, 0, 0]); }],
];
for (const flag of ['gpuAdmitted', 'visibilityCertified', 'normalsCertified']) {
  corruptions.push([`${flag} escalation`, p => { p[flag] = true; }]);
  corruptions.push([`${flag} omission`, p => { delete p[flag]; }]);
}
for (const field of fields.slice(0, 3)) {
  for (const value of [NaN, Infinity, -Infinity]) {
    corruptions.push([`${field} ${value}`, p => { p.streams[field][0] = value; }]);
  }
}
for (const field of fields) {
  corruptions.push([`${field} shared storage`, p => {
    const a = p.streams[field];
    p.streams[field] = new a.constructor(new SharedArrayBuffer(a.byteLength));
    p.streams[field].set(a);
  }]);
  corruptions.push([`${field} partial backing buffer`, p => {
    const a = p.streams[field], b = new a.constructor(a.length + 1);
    b.set(a, 1); p.streams[field] = b.subarray(1);
  }]);
}
for (const [label, mutate] of corruptions) test(`rejects corrupt packet: ${label}`, () => {
  const p = fresh(); mutate(p);
  assert.throws(() => restorePrimaryPlanetCover(p), undefined, label);
});

test('pack rejects fake, cloned, restored and non-owned covers', () => {
  const unowned = createPlanetScreenErrorCover({ ...options, relief: source });
  for (const fake of [null, {}, { ...cover }, structuredClone(cover), unowned,
    restorePrimaryPlanetCover(fresh())]) {
    assert.throws(() => packPrimaryPlanetCover(fake), /Owned primary cover/);
  }
  assert.throws(() => createOwnedPrimaryPlanetCover({ ...options, source: { ...source } }), /Owned geographic source/);
});

test('rejects aliased streams instead of claiming four independently transferable buffers', () => {
  const p = fresh();
  p.streams.bodyLow = p.streams.bodyHigh;
  assert.throws(() => restorePrimaryPlanetCover(p));
});

test('rejects grid header inconsistent with actual cooked mesh topology', () => {
  const p = fresh();
  p.cells = 2;
  assert.throws(() => restorePrimaryPlanetCover(p, { ...expected, cells: 2 }));
});

for (const cells of [2, 4, 8]) test(`real stitched grid ${cells} matches packet shape and rejects missing fan triangles`, () => {
  // Scale the viewport with grid density to keep this real LOD cook bounded.
  const smallViews = [{ ...views[0], width: 5 * cells ** 2, height: 3 * cells ** 2 }];
  const real = createOwnedPrimaryPlanetCover({ ...options, cells, views: smallViews });
  const stitched = real.plan.cells.findIndex(c => Object.values(c.edgeRefinement).some(Boolean));
  assert.ok(stitched >= 0, 'must exercise actual stitched fans');
  assert.ok(real.plan.cells.some(({ edgeRefinement: e }) =>
    e.minU && e.minV || e.minU && e.maxV || e.maxU && e.minV || e.maxU && e.maxV),
  'must exercise shared adjacent-corner fans');
  const packed = packPrimaryPlanetCover(real);
  const demand = { ...expected, cells, views: smallViews };
  compare(restorePrimaryPlanetCover(packed, demand), real);

  const shortened = structuredClone(packed);
  const descriptor = shortened.meshes[stitched];
  const cut = descriptor.indexOffset;
  const indices = shortened.streams.indices;
  const replacement = new Uint32Array(indices.length - 3);
  replacement.set(indices.subarray(0, cut));
  replacement.set(indices.subarray(cut + 3), cut);
  shortened.streams.indices = replacement;
  descriptor.indexCount -= 3;
  for (let i = stitched + 1; i < shortened.meshes.length; i++) shortened.meshes[i].indexOffset -= 3;
  assert.throws(() => restorePrimaryPlanetCover(shortened, demand), /grid topology/);

  // Real owned objects retain mutable typed-array elements: pack must recheck.
  const originalIndex = real.meshes[stitched].indices[0];
  try {
    real.meshes[stitched].indices[0] = real.meshes[stitched].positions.length / 3;
    assert.throws(() => packPrimaryPlanetCover(real), /transfer index/);
  } finally {
    real.meshes[stitched].indices[0] = originalIndex;
  }
});

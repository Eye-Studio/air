import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetMeshAggregateLayout as create, packPlanetMeshAggregateView as pack }
  from '../rhi/planet-mesh-aggregate-layout.mjs';
import { createPlanetMeshRayScene } from '../engine/terrain/planet-mesh-ray-scene.mjs';

function fixture(viewSlots = 3) {
  const sourceGeneration = 'aggregate-synthetic-v1';
  const meshes = [-4, -2].map(z => ({ generation: sourceGeneration, anchor: { x: 0, y: 0, z },
    positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 2, 0]), indices: new Uint32Array([0, 1, 2]) }));
  const scene = createPlanetMeshRayScene({ generation: sourceGeneration, radius: 6371000, meshes });
  const options = { terrainFloats: 65, geometryFloats: scene.data.length, chunkCount: scene.chunkCount, sourceGeneration, viewSlots };
  return { options, layout: create(options), frame: scene.frame({ x: 0, y: 0, z: 0 }), scene };
}

test('exact aligned layout preserves terrain prefix and places one geometry region after all views', () => {
  const { layout } = fixture();
  assert.deepEqual(layout, { terrainFloats: 65, geometryFloats: 48, chunkCount: 2, nodeCount: 3,
    sourceGeneration: 'aggregate-synthetic-v1', viewSlots: 3, viewRegionFloats: 64,
    viewOffsets: [128, 192, 256], geometryBase: 320, totalFloats: 368, totalBytes: 1472 });
  assert.ok(Object.isFrozen(layout) && Object.isFrozen(layout.viewOffsets));
  assert.throws(() => layout.viewOffsets.push(0), TypeError);
  for (const terrainFloats of [1, 63, 64, 65, 1024]) {
    const l = create({ terrainFloats, geometryFloats: 24, chunkCount: 1, sourceGeneration: 'aligned' });
    assert.ok(l.viewOffsets[0] >= terrainFloats && l.viewOffsets[0] - terrainFloats < 64);
    for (const [i, offset] of l.viewOffsets.entries()) {
      assert.equal(offset % 64, 0);
      assert.ok(offset + l.viewRegionFloats <= (l.viewOffsets[i + 1] ?? l.geometryBase));
    }
    assert.equal(l.geometryBase % 64, 0);
    assert.equal(l.totalFloats, l.geometryBase + 24);
  }
});

test('fixed 16-float header has absolute metadata bases and geometry-relative descriptors unchanged', () => {
  const { layout, frame } = fixture(), before = structuredClone(frame);
  const output = pack(layout, frame, { slot: 2, generation: 12345 });
  assert.equal(output.headerOffset, 256);
  assert.deepEqual(Array.from(output.data.subarray(0, 16)),
    [638217, 1, 12345, 3, 2, 272, 296, 320, 48, 2, 65, 368, 0, 0, 0, 0]);
  assert.deepEqual(output.data.subarray(16, 40), frame.tlas);
  assert.deepEqual(output.data.subarray(40, 56), frame.descriptors);
  assert.deepEqual(Array.from(output.data.subarray(56)), new Array(8).fill(0));
  assert.equal(output.data[44], 8, 'first triangle base is relative to geometry, not aggregate');
  assert.equal(output.data[52], 32);
  assert.deepEqual(frame, before);
  assert.ok(Object.isFrozen(output));
});

test('two and three view slots isolate headers/payloads without copying terrain or geometry', () => {
  for (const slots of [2, 3]) {
    const { layout, frame } = fixture(slots), aggregate = new Float32Array(layout.totalFloats).fill(-99);
    const copies = [];
    for (let slot = 0; slot < slots; slot++) {
      const packed = pack(layout, frame, { slot, generation: slot + 1 });
      aggregate.set(packed.data, packed.headerOffset); copies.push(packed);
    }
    assert.ok(aggregate.subarray(0, layout.terrainFloats).every(v => v === -99));
    assert.ok(aggregate.subarray(layout.geometryBase).every(v => v === -99));
    for (let slot = 0; slot < slots; slot++) {
      assert.equal(aggregate[layout.viewOffsets[slot] + 2], slot + 1);
      assert.equal(aggregate[layout.viewOffsets[slot] + 9], slot);
    }
    const saved = copies[1].data.slice();
    copies[0].data.fill(999); frame.tlas.fill(NaN); frame.descriptors.fill(NaN);
    assert.deepEqual(copies[1].data, saved, 'outputs own storage independently of inputs and other slots');
  }
});

test('strict schema, source generation, limits and exact total byte/f32 budgets fail closed', () => {
  const { options, layout } = fixture();
  assert.equal(create({ ...options, maxBufferBytes: layout.totalBytes }).totalBytes, layout.totalBytes);
  assert.throws(() => create({ ...options, maxBufferBytes: layout.totalBytes - 1 }), /budget/);
  for (const [field, bad] of [
    ['terrainFloats', 0], ['terrainFloats', .5], ['terrainFloats', 2 ** 24], ['geometryFloats', -1],
    ['geometryFloats', Infinity], ['geometryFloats', '48'], ['chunkCount', 0], ['chunkCount', 4097],
    ['chunkCount', NaN], ['viewSlots', 0], ['viewSlots', 4], ['viewSlots', 1.5],
    ['maxBufferBytes', 0], ['maxBufferBytes', NaN], ['maxBufferBytes', Number.MAX_SAFE_INTEGER + 1],
  ]) assert.throws(() => create({ ...options, [field]: bad }));
  for (const sourceGeneration of ['', ' ', 'bad\n', 'x'.repeat(1025), null, 1]) {
    assert.throws(() => create({ ...options, sourceGeneration }), /source generation/);
  }
  const minimal = { terrainFloats: 1, chunkCount: 1, viewSlots: 1, sourceGeneration: 'limit' };
  assert.equal(create({ ...minimal, geometryFloats: 2 ** 24 - 129 }).totalFloats, 2 ** 24 - 1);
  assert.throws(() => create({ ...minimal, geometryFloats: 2 ** 24 - 128 }), /f32 index limit/);
  assert.equal(create({ ...options, chunkCount: 4096 }).nodeCount, 8191);
  assert.throws(() => create());
});

test('only owned layouts, matching source generation, valid view slots and positive exact tickets pack', () => {
  const { layout, frame } = fixture();
  for (const forged of [null, {}, { ...layout }, structuredClone(layout), Object.create(layout)]) {
    assert.throws(() => pack(forged, frame, { slot: 0, generation: 1 }), /owned layout/);
  }
  for (const generation of [0, -1, .5, NaN, Infinity, 2 ** 24, '1', undefined]) {
    assert.throws(() => pack(layout, frame, { slot: 0, generation }), /ticket generation/);
  }
  assert.equal(pack(layout, frame, { slot: 0, generation: 2 ** 24 - 1 }).data[2], 2 ** 24 - 1);
  for (const slot of [-1, 3, .5, NaN, '0', undefined]) {
    assert.throws(() => pack(layout, frame, { slot, generation: 1 }), /view slot/);
  }
  for (const generation of ['old-source', '', 1, undefined]) {
    assert.throws(() => pack(layout, { ...frame, generation }, { slot: 0, generation: 1 }), /stale source generation/);
  }
  assert.throws(() => pack(layout, null, { slot: 0, generation: 1 }), /source generation/);
});

test('payload metadata poison, malformed shapes, nonfinite and shared arrays reject', () => {
  for (const mutate of [
    f => f.nodeCount = 1, f => f.tlas = new Float64Array(f.tlas), f => f.tlas = new Float32Array(8),
    f => f.descriptors = new Float64Array(f.descriptors), f => f.descriptors = new Float32Array(8),
    f => f.tlas[0] = NaN, f => f.descriptors[0] = Infinity,
  ]) {
    const { layout, frame } = fixture(), changed = structuredClone(frame); mutate(changed);
    assert.throws(() => pack(layout, changed, { slot: 0, generation: 1 }));
  }
  if (typeof SharedArrayBuffer !== 'undefined') for (const key of ['tlas', 'descriptors']) {
    const { layout, frame } = fixture(), changed = { ...frame };
    changed[key] = new Float32Array(new SharedArrayBuffer(frame[key].byteLength)); changed[key].set(frame[key]);
    assert.throws(() => pack(layout, changed, { slot: 0, generation: 1 }), /payload/);
  }
});

test('TLAS rejects bad escapes, duplicate/missing chunks, internal ids, inverted and nonenclosing bounds', () => {
  for (const mutate of [
    d => d[3] = 2, d => d[3] = 4, d => d[3] = 2.5, d => d[7] = -2,
    d => d[11] = 3, d => d[15] = d[23], d => d[15] = 2, d => d[15] = .5,
    d => d[0] = d[4] + 1,
    d => d[0] = d[8] + .5,
    d => d[4] = d[12] - .5,
  ]) {
    const { layout, frame } = fixture(), changed = structuredClone(frame); mutate(changed.tlas);
    assert.throws(() => pack(layout, changed, { slot: 0, generation: 1 }), /TLAS/);
  }
});

test('descriptor node counts, complete geometry ranges, reserved fields and BLAS overlap reject', () => {
  for (const mutate of [
    d => d[3] = 0, d => d[3] = 2, d => d[3] = 1.5, d => d[3] = 262145,
    d => d[4] = -1, d => d[4] = 7, d => d[4] = 8.5, d => d[4] = 48,
    d => d[12] = 40, d => d[12] = 8,
    d => d[5] = 1, d => d[6] = 1, d => d[7] = 1,
  ]) {
    const { layout, frame } = fixture(), changed = structuredClone(frame); mutate(changed.descriptors);
    assert.throws(() => pack(layout, changed, { slot: 0, generation: 1 }), /BLAS|descriptor/);
  }
});

test('packing accepts real multi-triangle chunks and owns copies without changing caller arrays', () => {
  const generation = 'multi-triangle';
  const scene = createPlanetMeshRayScene({ generation, radius: 6371000, meshes: [0, 5, 10].map(x => ({
    generation, anchor: { x, y: 0, z: 0 }, positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]),
    indices: new Uint32Array([0, 1, 2, 1, 3, 2]),
  })) });
  const frame = scene.frame({ x: 1e12, y: 2, z: 3 }, { x: 1e12, y: 0, z: 0 });
  const layout = create({ terrainFloats: 16, geometryFloats: scene.data.length, chunkCount: 3, sourceGeneration: generation });
  const before = structuredClone(frame), out = pack(layout, frame, { slot: 0, generation: 7 });
  assert.deepEqual(frame, before);
  assert.deepEqual(out.data.subarray(16, 16 + frame.tlas.length), frame.tlas);
  const saved = out.data.slice(); frame.tlas.fill(999); frame.descriptors.fill(999);
  assert.deepEqual(out.data, saved);
});

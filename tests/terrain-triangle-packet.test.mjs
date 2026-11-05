import test from 'node:test';
import assert from 'node:assert/strict';
import { createTerrainTrianglePacket } from '../rhi/terrain-triangle-packet.mjs';
import { packIndexedTerrainMesh } from '../rhi/indexed-terrain-mesh.mjs';
import { createBoundaryLockedGridLods } from '../engine/terrain/boundary-locked-lod.mjs';

const fixture = () => ({
  positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 3, 0, 2, 3, 0]),
  indices: new Uint32Array([2, 0, 1, 1, 3, 2]),
  errorMeters: 1.5, sourceErrorMeters: .5, linearErrorScale: 2,
  quantizationErrorMeters: .25, constructionErrorMeters: .25,
});
const packet = (packed = fixture(), maxBytes = 96) =>
  createTerrainTrianglePacket(packed, { maxBytes });

test('expands tightly packed vec4 vertices in original index order and winding', () => {
  const result = packet();
  assert.ok(result.data instanceof Float32Array);
  assert.deepEqual(Array.from(result.data), [
    0, 3, 0, 1, 0, 0, 0, 1, 2, 0, 0, 1,
    2, 0, 0, 1, 2, 3, 0, 1, 0, 3, 0, 1,
  ]);
  assert.equal(result.triangleCount, 2);
  assert.equal(result.byteLength, 96);
  assert.equal(result.data.byteLength, 96);
  assert.equal(result.data.byteOffset, 0);
  assert.equal(result.data.buffer.byteLength, 96);
  assert.ok(Object.isFrozen(result));
  assert.throws(() => { result.triangleCount = 4; }, TypeError);
});

test('owns its data independently of inputs, other packets and later mutations', () => {
  const source = fixture(), a = packet(source), b = packet(source);
  const expected = a.data.slice();
  source.positions.fill(99);
  source.indices.fill(0);
  source.errorMeters = 99;
  assert.deepEqual(a.data, expected);
  assert.equal(a.errorMeters, 1.5);
  a.data.fill(-1);
  assert.deepEqual(b.data, expected);
  assert.ok(source.positions.every(value => value === 99));
  assert.notEqual(a.data.buffer, source.positions.buffer);
  assert.notEqual(a.data.buffer, source.indices.buffer);
});

test('respects typed-array subview bounds and preserves negative zero', () => {
  const source = fixture();
  source.positions = new Float32Array([NaN, -0, 0, 0, 2, 0, 0, 0, 3, 0, NaN]).subarray(1, 10);
  source.indices = new Uint32Array([999, 0, 1, 2, 999]).subarray(1, 4);
  const result = packet(source, 48);
  assert.equal(result.byteLength, 48);
  assert.ok(Object.is(result.data[0], -0));
});

test('requires an explicit positive safe integer byte budget', () => {
  assert.throws(() => createTerrainTrianglePacket(fixture()), /maxBytes/);
  for (const maxBytes of [undefined, null, 0, -1, .5, NaN, Infinity, '96', 2 ** 53])
    assert.throws(() => createTerrainTrianglePacket(fixture(), { maxBytes }), /maxBytes/);
  assert.equal(packet(fixture(), Number.MAX_SAFE_INTEGER).byteLength, 96);
});

test('checks full triangle byte budget before inspecting geometry or allocating output', () => {
  const source = fixture();
  source.positions[0] = NaN;
  assert.throws(() => packet(source, 95), /budget/);
  assert.throws(() => packet(fixture(), 48), /budget/);
  assert.equal(packet(fixture(), 96).byteLength, 96);
});

test('rejects malformed geometry types, lengths, empty indices and incomplete triangles', () => {
  for (const source of [null, {}, { ...fixture(), positions: [] },
    { ...fixture(), positions: new Float64Array(12) },
    { ...fixture(), positions: new Float32Array(0) },
    { ...fixture(), positions: new Float32Array(8) },
    { ...fixture(), positions: new Float32Array(10) },
    { ...fixture(), indices: [0, 1, 2] },
    { ...fixture(), indices: new Uint16Array([0, 1, 2]) },
    { ...fixture(), indices: new Uint32Array() },
    { ...fixture(), indices: new Uint32Array([0, 1]) }])
    assert.throws(() => packet(source), /triangles/);
});

test('rejects nonfinite positions including unreferenced vertices', () => {
  for (const value of [NaN, Infinity, -Infinity]) {
    const source = fixture();
    source.indices = new Uint32Array([0, 1, 2]);
    source.positions[11] = value;
    assert.throws(() => packet(source), /nonfinite/);
  }
});

test('rejects indices at and beyond the vertex bound', () => {
  for (const index of [4, 5, 0xffffffff]) {
    const source = fixture();
    source.indices[5] = index;
    assert.throws(() => packet(source), /out of range/);
  }
});

test('rejects missing, nonnumeric, negative and nonfinite certificate fields', () => {
  for (const key of ['errorMeters', 'sourceErrorMeters', 'quantizationErrorMeters',
    'constructionErrorMeters', 'linearErrorScale']) {
    for (const value of [undefined, null, '1', -1, NaN, Infinity, -Infinity])
      assert.throws(() => packet({ ...fixture(), [key]: value }), /certificate/);
    const source = fixture();
    delete source[key];
    assert.throws(() => packet(source), /certificate/);
  }
  for (const value of [0, .9999999999999999])
    assert.throws(() => packet({ ...fixture(), linearErrorScale: value }), /certificate/);
});

test('preserves certificates without repair and rejects an underreported component sum', () => {
  const source = fixture(), result = packet(source);
  for (const key of ['errorMeters', 'sourceErrorMeters', 'linearErrorScale',
    'quantizationErrorMeters', 'constructionErrorMeters']) assert.equal(result[key], source[key]);
  assert.throws(() => packet({ ...source, errorMeters: 1.49 }), /component bound/);
  assert.equal(packet({ ...source, errorMeters: 2 }).errorMeters, 2);
  const rounded = { ...source, sourceErrorMeters: .1, linearErrorScale: 1,
    quantizationErrorMeters: .2, constructionErrorMeters: .3, errorMeters: .6 };
  assert.equal(packet(rounded).errorMeters, .6);
  assert.throws(() => packet({ ...rounded, errorMeters: .6 - 1e-14 }), /component bound/);
  assert.throws(() => packet({ ...source, sourceErrorMeters: 1e-300,
    errorMeters: 0, quantizationErrorMeters: 0, constructionErrorMeters: 0 }), /component bound/);
});

test('rejects certificate multiplication and addition overflow', () => {
  assert.throws(() => packet({ ...fixture(), sourceErrorMeters: Number.MAX_VALUE,
    errorMeters: Number.MAX_VALUE }), /component bound/);
  assert.throws(() => packet({ ...fixture(), sourceErrorMeters: 0,
    quantizationErrorMeters: Number.MAX_VALUE, constructionErrorMeters: Number.MAX_VALUE,
    errorMeters: Number.MAX_VALUE }), /component bound/);
});

test('accepts zero error and actual indexed terrain packer certificates', () => {
  assert.equal(packet({ ...fixture(), errorMeters: 0, sourceErrorMeters: 0,
    quantizationErrorMeters: 0, constructionErrorMeters: 0, linearErrorScale: 1 }).errorMeters, 0);
  const lods = createBoundaryLockedGridLods({ cells: 2, spacing: .3,
    heights: new Float32Array(9) });
  const packed = packIndexedTerrainMesh(lods.copyMesh('stride-1'), {
    cells: 2, spacing: .3, cellOriginX: 0, cellOriginZ: 0,
    regionOrigin: { x: 1e9, y: 6371000, z: -1e9 },
    renderOrigin: { x: 1e9, y: 6371000, z: -1e9 },
    east: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 }, south: { x: 0, y: 0, z: 1 },
  });
  const result = packet(packed, packed.indices.length * 16);
  assert.equal(result.errorMeters, packed.errorMeters);
  assert.equal(result.triangleCount, packed.indices.length / 3);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const source = fs.readFileSync(new URL('engine/render/primary-hit-stats.js', root), 'utf8');
const window = {};
vm.runInNewContext(source, { window, ArrayBuffer, DataView });
const { getLayout, analyze } = window.EnginePrimaryHitStats;
const plain = value => JSON.parse(JSON.stringify(value));

function halfInteger(value) {
  if (value === 0) return 0;
  const exponent = Math.floor(Math.log2(value));
  return ((exponent + 15) << 10) | ((value / 2 ** exponent - 1) * 1024);
}

function fixture(width, height, offset = 0) {
  const layout = getLayout(width, height);
  const hit0 = new Uint8Array(new ArrayBuffer(layout.hit0.byteLength + offset + 8), offset, layout.hit0.byteLength);
  const hit2 = new Uint8Array(new ArrayBuffer(layout.hit2.byteLength + offset + 8), offset, layout.hit2.byteLength);
  hit0.fill(255);
  hit2.fill(255);
  const d0 = new DataView(hit0.buffer, hit0.byteOffset, hit0.byteLength);
  const d2 = new DataView(hit2.buffer, hit2.byteOffset, hit2.byteLength);
  return {
    width, height, hit0, hit2, layout, d0, d2,
    set(index, distance, flags, raw = false) {
      const y = Math.floor(index / width), x = index % width;
      d0.setFloat32(y * layout.hit0.bytesPerRow + x * 16 + 12, distance, true);
      d2.setUint16(y * layout.hit2.bytesPerRow + x * 8 + 4, raw ? flags : halfInteger(flags), true);
    },
  };
}

test('actual GBuffer producer/load source agrees with distance, flags, formats and rigid bit', () => {
  vm.runInNewContext(fs.readFileSync(new URL('shaders/webgpu/ray-pro-gbuffer.js', root), 'utf8'), { window });
  const chunks = window.EngineShaderChunks.webgpuRay;
  const common = chunks.createRayProGBufferCommonWGSL();
  const expression = common.match(/fn packHitFlags\(hit: Hit\) -> f32\s*\{\s*return ([^;]+);/)[1];
  const pack = new Function('hit', `return ${expression};`);
  for (let flags = 0; flags < 16; flags++) {
    assert.equal(pack({ isGravityBody: flags & 1, isCharacter: (flags >> 1) & 1,
      isRing: (flags >> 2) & 1, isWater: (flags >> 3) & 1 }), flags);
  }
  const store = chunks.createRayProGBufferStoreWGSL();
  assert.match(store, /textureStore\(gbufHit0, pixel, vec4f\(hit.normal, hit.t\)\)/);
  assert.match(store, /textureStore\(gbufHit1, pixel, vec4f\(hit.color, hit.reflectivity\)\)/);
  assert.match(store, /textureStore\(gbufHit2, pixel, vec4f\(hit.roughness, hit.emission, packHitFlags\(hit\), hit.sphereId\)\)/);
  assert.match(chunks.createRayProGBufferPrimaryWGSL(), /gbufHit0: texture_storage_2d<rgba32float, write>/);
  assert.match(chunks.createRayProGBufferPrimaryWGSL(), /gbufHit2: texture_storage_2d<rgba16float, write>/);
  assert.match(chunks.createRayProGBufferLoadWGSL(), /unpackHitFlags\(h2.b\)/);
  assert.match(chunks.createRayProGBufferLoadWGSL(), /i32\(flags \+ 0.01\) & 64/);
  assert.match(fs.readFileSync(new URL('shaders/webgpu/character.js', root), 'utf8'), /out.material = vec4f\(motionPx, 18.0, -1.0\)/);
  assert.match(fs.readFileSync(new URL('shaders/webgpu/rigid-pro-surface.mjs', root), 'utf8'), /out.material=vec4f\(motion,80.0,/);
});

test('all 64 known flag combinations include post-transport raster metadata; misses never count as glass', () => {
  const f = fixture(64, 2);
  for (let i = 0; i < 64; i++) {
    const flags = (i & 31) | ((i & 32) << 1);
    f.set(i, i, flags);
    f.set(64 + i, -1, flags);
    const single = fixture(1, 1);
    single.set(0, i, flags);
    const s = analyze(single);
    for (const [name, bit] of [['body', 1], ['character', 2], ['ring', 4], ['water', 8], ['rigid', 64]]) {
      assert.equal(s[name], Number(Boolean(flags & bit)), `${name} for ${flags}`);
    }
    assert.equal(s.ordinary, Number((flags & ~16) === 0));
    assert.equal(s.primaryGlass, Number(Boolean(flags & 4)));
    assert.equal(s.conservativeTransmission, Number(Boolean(flags & 12)));
  }
  assert.deepEqual(plain(analyze(f)), {
    pixels: 128, validHits: 64, miss: 64, unknown: 0,
    ring: 32, water: 32, character: 32, body: 32, rigid: 32, ordinary: 2,
    primaryGlass: 32, conservativeTransmission: 48, minDistance: 0, maxDistance: 63,
  });
});

test('half subnormals, fractional/negative/unknown flags, NaNs and infinities fail closed', () => {
  const invalid = [0x0001, 0x03ff, 0x8001, 0x83ff, 0x3800, 0xbc00,
    0x7c00, 0xfc00, 0x7c01, 0x7e00, 0xfe00, halfInteger(32), halfInteger(128)];
  const f = fixture(invalid.length * 2 + 3, 1);
  invalid.forEach((bits, i) => { f.set(i, 10, bits, true); f.set(i + invalid.length, -1, bits, true); });
  [NaN, Infinity, -Infinity].forEach((t, i) => f.set(invalid.length * 2 + i, t, 4));
  const s = analyze(f);
  assert.equal(s.unknown, f.width);
  assert.equal(s.validHits + s.miss + s.ordinary + s.primaryGlass, 0);
  assert.equal(s.minDistance, null);
  assert.equal(s.maxDistance, null);
  assert.deepEqual(plain(s), { ...s });
});

test('padded rows, unaligned typed-view offsets, ArrayBuffers and DataViews agree', () => {
  const f = fixture(17, 3, 3);
  assert.equal(f.layout.hit0.bytesPerRow, 512);
  assert.equal(f.layout.hit2.bytesPerRow, 256);
  for (let i = 0; i < 51; i++) f.set(i, i + 0.25, i % 2 ? 4 : 8);
  const expected = analyze(f);
  assert.equal(expected.validHits, 51);
  assert.equal(expected.unknown, 0);
  assert.equal(expected.minDistance, 0.25);
  assert.equal(expected.maxDistance, 50.25);
  assert.deepEqual(plain(analyze({ ...f, hit0: f.d0, hit2: f.d2 })), plain(expected));
  assert.deepEqual(plain(analyze({ ...f, hit0: f.hit0.slice().buffer, hit2: f.hit2.slice().buffer })), plain(expected));
});

test('reads only hit0.w and hit2.b, never roughness/emission/reflectivity/sphereId', () => {
  const f = fixture(1, 1);
  f.set(0, 42, 4);
  f.d0.setFloat32(0, -100, true);
  f.d0.setFloat32(4, NaN, true);
  f.d0.setFloat32(8, Infinity, true);
  f.d2.setUint16(0, halfInteger(8), true);
  f.d2.setUint16(2, 0x7e00, true);
  f.d2.setUint16(6, halfInteger(64), true);
  assert.equal(analyze(f).primaryGlass, 1);
  assert.equal(analyze(f).water + analyze(f).rigid, 0);
  f.d2.setUint16(4, 0, true);
  assert.equal(analyze(f).ordinary, 1);
  f.d0.setFloat32(12, -1, true);
  f.d2.setUint16(4, halfInteger(4), true);
  assert.equal(analyze(f).miss, 1);
  assert.equal(analyze(f).primaryGlass, 0);
});

test('layout validates dimensions, independently aligns rows and enforces combined 64 MiB cap', () => {
  assert.deepEqual(plain(getLayout(1, 1)), {
    width: 1, height: 1, pixels: 1,
    hit0: { bytesPerPixel: 16, bytesPerRow: 256, byteLength: 256 },
    hit2: { bytesPerPixel: 8, bytesPerRow: 256, byteLength: 256 }, totalBytes: 512,
  });
  assert.equal(getLayout(1, 131072).totalBytes, 64 * 1024 * 1024);
  assert.throws(() => getLayout(1, 131073), /64 MiB/);
  assert.throws(() => getLayout(4096, 1024), /64 MiB/);
  for (const bad of [0, -1, 1.5, NaN, Infinity, '1', null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => getLayout(bad, 1), /dimensions/);
    assert.throws(() => getLayout(1, bad), /dimensions/);
  }
  assert.throws(() => getLayout(Number.MAX_SAFE_INTEGER, 1), /64 MiB/);
});

test('short/malformed/detached buffers and malformed analysis inputs are rejected, not read through', () => {
  const f = fixture(1, 2);
  for (const key of ['hit0', 'hit2']) {
    for (const bad of [null, undefined, {}, [], 'bytes', new ArrayBuffer(0), new Uint8Array(511)]) {
      assert.throws(() => analyze({ ...f, [key]: bad }));
    }
    const backing = new Uint8Array(2048);
    assert.throws(() => analyze({ ...f, [key]: backing.subarray(200, 711) }), /shorter/);
    const detached = new ArrayBuffer(512);
    structuredClone(detached, { transfer: [detached] });
    assert.throws(() => analyze({ ...f, [key]: detached }));
  }
  assert.throws(() => analyze(null));
  assert.throws(() => analyze({}));
});

test('signed half zero is valid ordinary and zero distance is a valid hit', () => {
  const f = fixture(2, 1);
  f.set(0, -0, 0x8000, true);
  f.set(1, 0, 0, true);
  const s = analyze(f);
  assert.equal(s.validHits, 2);
  assert.equal(s.ordinary, 2);
  assert.equal(s.unknown, 0);
  assert.equal(JSON.stringify(s).includes('null'), false);
});

function addColor(f, offset = 3) {
  const layout = getLayout(f.width, f.height, { includeColor: true });
  f.hit1 = new Uint8Array(new ArrayBuffer(layout.hit1.byteLength + offset), offset);
  f.hit1.fill(255); // Padding and reflectivity must never enter body aggregates.
  f.d1 = new DataView(f.hit1.buffer, f.hit1.byteOffset, f.hit1.byteLength);
  f.detail = (index, normal, albedoBits) => {
    const y = Math.floor(index / f.width), x = index % f.width;
    for (let c = 0; c < 3; c++) {
      f.d0.setFloat32(y * layout.hit0.bytesPerRow + x * 16 + c * 4, normal[c], true);
      f.d1.setUint16(y * layout.hit1.bytesPerRow + x * 8 + c * 2, albedoBits[c], true);
    }
  };
  return f;
}

test('optional color layout preserves default bytes and enforces combined third-buffer limit', () => {
  assert.deepEqual(plain(getLayout(17, 3, { includeColor: false })), plain(getLayout(17, 3)));
  const l = getLayout(17, 3, { includeColor: true });
  assert.deepEqual(plain(l.hit1), { bytesPerPixel: 8, bytesPerRow: 256, byteLength: 768 });
  assert.equal(l.totalBytes, getLayout(17, 3).totalBytes + 768);
  assert.equal(getLayout(32, 65536, { includeColor: true }).totalBytes, 64 * 1024 * 1024);
  assert.throws(() => getLayout(32, 65537, { includeColor: true }), /64 MiB/);
  assert.equal(getLayout(1, 100000).totalBytes, 51200000);
  assert.throws(() => getLayout(1, 100000, { includeColor: true }), /64 MiB/);
  for (const includeColor of [0, 1, null, 'true', {}, []]) {
    assert.throws(() => getLayout(1, 1, { includeColor }), /boolean/);
  }
});

test('body detail decodes signed normals and linear half albedo, ignores padding and preserves classes', () => {
  const f = addColor(fixture(17, 9, 3));
  for (let i = 0; i < 153; i++) f.set(i, 20, 0);
  f.set(0, 8, 1); f.detail(0, [-1, 0, 1], [0x3800, 0x3c00, 0x4000]);
  f.set(152, 2, 3); f.detail(152, [1, 2, -1], [0x3400, 0x0001, 0xbc00]);
  f.set(1, -1, 1); f.set(2, NaN, 1);
  const result = analyze(f), d = result.bodyDetail;
  const { bodyDetail, ...classes } = result;
  assert.deepEqual(plain(classes), plain(analyze({ ...f, hit1: undefined })));
  assert.equal(d.count, 2);
  assert.deepEqual(plain(d.distance), { min: 2, max: 8, mean: 5 });
  assert.deepEqual(plain(d.normal), { min: [-1, 0, -1], max: [1, 2, 1], mean: [0, 1, 0], invalidComponents: [0, 0, 0] });
  assert.deepEqual(plain(d.albedo.min), [0.25, 2 ** -24, -1]);
  assert.deepEqual(plain(d.albedo.max), [0.5, 1, 2]);
  assert.deepEqual(plain(d.albedo.mean), [0.375, (1 + 2 ** -24) / 2, 0.5]);
  assert.deepEqual(plain(d.nearest), { x: 16, y: 8, distance: 2, normal: [1, 2, -1], albedo: [0.25, 2 ** -24, -1] });
  assert.equal(d.farthest.x, 0); assert.equal(d.farthest.y, 0);
  assert.equal(d.bands.length, 8);
  assert.deepEqual(plain(d.bands[0]), { startRow: 0, endRow: 2, count: 1, minDistance: 8, maxDistance: 8 });
  assert.deepEqual(plain(d.bands[7]), { startRow: 8, endRow: 9, count: 1, minDistance: 2, maxDistance: 2 });
  assert.deepEqual(plain(analyze({ ...f, hit1: f.d1 })), plain(result));
  assert.deepEqual(plain(analyze({ ...f, hit1: f.hit1.slice().buffer })), plain(result));
});

test('nonfinite detail components are counted independently and do not change valid-hit classification', () => {
  const f = addColor(fixture(2, 1));
  f.set(0, 4, 1); f.detail(0, [NaN, Infinity, -Infinity], [0x7e00, 0x7c00, 0xfc00]);
  f.set(1, 6, 1); f.detail(1, [NaN, -2, 3], [0x7e00, 0x3800, 0x3c00]);
  const s = analyze(f), d = s.bodyDetail;
  assert.equal(s.body, 2); assert.equal(s.unknown, 0);
  assert.deepEqual(plain(d.normal.invalidComponents), [2, 1, 1]);
  assert.deepEqual(plain(d.albedo.invalidComponents), [2, 1, 1]);
  assert.deepEqual(plain(d.normal.mean), [null, -2, 3]);
  assert.deepEqual(plain(d.albedo.mean), [null, 0.5, 1]);
  assert.deepEqual(plain(d.nearest.normal), [null, null, null]);
  assert.deepEqual(plain(d.nearest.albedo), [null, null, null]);
  assert.equal(d.distance.mean, 5);
  for (const band of d.bands) assert.equal(band.count, band.startRow === 0 && band.endRow === 1 ? 2 : 0);
});

test('color detail handles zero bodies, ties, short buffers and malformed optional input', () => {
  const f = addColor(fixture(2, 1));
  f.set(0, -1, 1); f.set(1, 5, 0);
  let d = analyze(f).bodyDetail;
  assert.equal(d.count, 0);
  assert.deepEqual(plain(d.distance), { min: null, max: null, mean: null });
  assert.equal(d.nearest, null); assert.equal(d.farthest, null);
  assert.deepEqual(plain(d.normal.mean), [null, null, null]);
  for (let i = 0; i < 2; i++) { f.set(i, 7, 1); f.detail(i, [0, 1, 0], [0, 0, 0]); }
  d = analyze(f).bodyDetail;
  assert.equal(d.nearest.x, 0); assert.equal(d.farthest.x, 0);
  assert.equal(Object.hasOwn(analyze({ ...f, hit1: undefined }), 'bodyDetail'), false);
  for (const hit1 of [null, {}, [], new Uint8Array(255)]) assert.throws(() => analyze({ ...f, hit1 }));
  const detached = new ArrayBuffer(256);
  structuredClone(detached, { transfer: [detached] });
  assert.throws(() => analyze({ ...f, hit1: detached }));
});

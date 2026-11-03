import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../engine/render/primary-hit-stats.js', import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(source, { window, ArrayBuffer, DataView });
const { getLayout, analyze } = window.EnginePrimaryHitStats;
const local = value => structuredClone(value);

function fixture(width, height) {
  const layout = getLayout(width, height, { includeColor: true });
  const f = { width, height, layout };
  for (const key of ['hit0', 'hit1', 'hit2']) {
    f[key] = new Uint8Array(new ArrayBuffer(layout[key].byteLength + 11), 3, layout[key].byteLength);
    f[key].fill(255);
    f[`d${key.at(-1)}`] = new DataView(f[key].buffer, f[key].byteOffset, f[key].byteLength);
  }
  f.set = (x, y, { distance = 10, flags = 0x3c00,
    normal = [-1, 0.25, 2], albedo = [0x3800, 0xbc00, 0x4000] } = {}) => {
    const p0 = y * layout.hit0.bytesPerRow + x * 16;
    const p1 = y * layout.hit1.bytesPerRow + x * 8;
    const p2 = y * layout.hit2.bytesPerRow + x * 8;
    f.d0.setFloat32(p0 + 12, distance, true);
    f.d2.setUint16(p2 + 4, flags, true);
    for (let c = 0; c < 3; c++) {
      f.d0.setFloat32(p0 + c * 4, normal[c], true);
      f.d1.setUint16(p1 + c * 2, albedo[c], true);
    }
  };
  return f;
}

function grid(f) {
  const result = analyze(f);
  assert.ok(result.bodyDetail?.sampleGrid, 'hit1 must enable bodyDetail.sampleGrid');
  return local(result.bodyDetail.sampleGrid);
}

test('fixed 16x16 row-major coordinates decode independently padded rows and unaligned views', () => {
  const f = fixture(17, 19);
  assert.equal(f.layout.hit0.bytesPerRow, 512);
  assert.equal(f.layout.hit1.bytesPerRow, 256);
  assert.equal(f.layout.hit2.bytesPerRow, 256);
  for (let y = 0; y < f.height; y++) {
    for (let x = 0; x < f.width; x++) {
      f.set(x, y, { distance: y * 100 + x + 0.25, normal: [x, -y, 0.5] });
    }
  }
  const xs = [0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 11, 12, 13, 14, 15, 16];
  const ys = [0, 1, 2, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 16, 17, 18];
  const expected = { columns: 16, rows: 16, samples: ys.flatMap(y => xs.map(x => ({
    x, y, distance: y * 100 + x + 0.25, flags: 1,
    normal: [x, -y, 0.5], albedo: [0.5, -1, 2],
  }))) };
  assert.deepEqual(grid(f), expected);
  assert.deepEqual(grid({ ...f, hit0: f.d0, hit1: f.d1, hit2: f.d2 }), expected);
  assert.deepEqual(grid({ ...f, hit0: f.hit0.slice().buffer,
    hit1: f.hit1.slice().buffer, hit2: f.hit2.slice().buffer }), expected);
});

test('mini-target grids visit every pixel exactly once, including one-dimensional targets', () => {
  for (const [width, height] of [[1, 1], [1, 7], [9, 1], [3, 5], [16, 16]]) {
    const f = fixture(width, height);
    const coordinates = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        f.set(x, y, { distance: y * width + x });
        coordinates.push([x, y]);
      }
    }
    const g = grid(f);
    assert.equal(g.columns, width);
    assert.equal(g.rows, height);
    assert.deepEqual(g.samples.map(s => [s.x, s.y]), coordinates);
    assert.equal(new Set(g.samples.map(s => `${s.x},${s.y}`)).size, width * height);
    assert.deepEqual(g.samples.map(s => s.distance), coordinates.map((_, i) => i));
  }
});

test('larger and mixed-size targets cap samples at 256 without filtering missing body witnesses', () => {
  for (const [width, height] of [[64, 48], [33, 2], [2, 33]]) {
    const f = fixture(width, height);
    const g = grid(f);
    assert.equal(g.columns, Math.min(16, width));
    assert.equal(g.rows, Math.min(16, height));
    assert.equal(g.samples.length, g.columns * g.rows);
    assert.ok(g.samples.length <= 256);
    assert.equal(new Set(g.samples.map(s => `${s.x},${s.y}`)).size, g.samples.length);
    g.samples.forEach((s, i) => {
      assert.equal(s.x, Math.floor((i % g.columns + 0.5) * width / g.columns));
      assert.equal(s.y, Math.floor((Math.floor(i / g.columns) + 0.5) * height / g.rows));
      assert.equal(s.distance, null);
      assert.equal(s.flags, null);
      assert.deepEqual(s.normal, [null, null, null]);
      assert.deepEqual(s.albedo, [null, null, null]);
    });
  }
});

test('misses, non-body hits and unknown flags retain raw finite witnesses; nonfinite components become null', () => {
  const f = fixture(9, 1);
  f.set(0, 0, { distance: -7, flags: 0x3c00 });
  f.set(1, 0, { distance: 3, flags: 0 });
  f.set(2, 0, { distance: NaN, flags: 0x3c00,
    normal: [NaN, Infinity, -Infinity], albedo: [0x7e00, 0x7c00, 0xfc00] });
  f.set(3, 0, { distance: Infinity, flags: 0xbc00,
    normal: [-0.5, NaN, 3], albedo: [0x0001, 0xfe00, 0x8001] });
  f.set(4, 0, { distance: -Infinity, flags: 0x3800 });
  f.set(5, 0, { distance: 8, flags: 0x5000 }); // Finite unknown flag bit32.
  f.set(6, 0, { distance: 9, flags: 0x7e00 });
  f.set(7, 0, { distance: 10, flags: 0x7c00 });
  f.set(8, 0, { distance: 11, flags: 0xfc00 });
  const samples = grid(f).samples;
  const expected = [
    { distance: -7, flags: 1 }, { distance: 3, flags: 0 },
    { distance: null, flags: 1, normal: [null, null, null], albedo: [null, null, null] },
    { distance: null, flags: -1, normal: [-0.5, null, 3], albedo: [2 ** -24, null, -(2 ** -24)] },
    { distance: null, flags: 0.5 }, { distance: 8, flags: 32 }, { distance: 9, flags: null },
    { distance: 10, flags: null }, { distance: 11, flags: null },
  ];
  assert.deepEqual(samples, expected.map((s, x) => ({ x, y: 0,
    normal: [-1, 0.25, 2], albedo: [0.5, -1, 2], ...s })));
  const result = analyze(f);
  assert.equal(result.bodyDetail.count, 0);
  assert.equal(result.miss, 1);
  assert.equal(result.unknown, 7);
  assert.equal(result.validHits, 1);
});

test('sample grids are absent when optional hit1 is omitted or undefined', () => {
  const f = fixture(2, 2);
  for (const input of [{ width: f.width, height: f.height, hit0: f.hit0, hit2: f.hit2 },
    { ...f, hit1: undefined }]) {
    const result = analyze(input);
    assert.equal(Object.hasOwn(result, 'bodyDetail'), false);
    assert.equal(Object.hasOwn(result, 'sampleGrid'), false);
    assert.equal(JSON.stringify(result).includes('samples'), false);
  }
});

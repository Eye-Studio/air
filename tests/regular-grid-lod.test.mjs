import test from 'node:test';
import assert from 'node:assert/strict';
import { createRegularGridLods } from '../engine/terrain/regular-grid-lod.mjs';
import { createGeometryLodPolicy } from '../engine/render/geometry-lod.mjs';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';

// Independent barycentric plane construction, rather than producer interpolation.
function sample(grid, x, z) {
  const n = grid.cells, ix = Math.min(n - 1, Math.floor(x)), iz = Math.min(n - 1, Math.floor(z));
  const u = x - ix, v = z - iz, h = (a, b) => grid.heights[(iz + b) * (n + 1) + ix + a];
  const vertices = u + v <= 1 ? [[0, 0, h(0, 0)], [0, 1, h(0, 1)], [1, 0, h(1, 0)]]
    : [[1, 0, h(1, 0)], [0, 1, h(0, 1)], [1, 1, h(1, 1)]];
  const [[ax, az, ay], [bx, bz, by], [cx, cz, cy]] = vertices;
  const det = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
  const w0 = ((bz - cz) * (u - cx) + (cx - bx) * (v - cz)) / det;
  const w1 = ((cz - az) * (u - cx) + (ax - cx) * (v - cz)) / det;
  return w0 * ay + w1 * by + (1 - w0 - w1) * cy;
}

test('complete dyadic levels retain all cells and own heights; no triangle sampling holes', () => {
  const heights = Float32Array.from({ length: 81 }, (_, i) => (i % 9) * .5 + Math.floor(i / 9));
  const result = createRegularGridLods({ cells: 8, spacing: 4, heights });
  heights.fill(NaN);
  assert.deepEqual(result.levels.map(l => l.triangleCount), [128, 32, 8, 2]);
  assert.equal(result.levels[0].errorMeters, 0);
  for (const l of result.levels.slice(1)) assert.ok(l.errorMeters < 1e-10);
  for (const l of result.levels) {
    const grid = result.copyLevel(l.id);
    assert.equal(grid.heights.length, (l.cells + 1) ** 2);
    assert.equal(grid.halfExtent, 16); assert.equal(grid.spacing * grid.cells, 32);
    grid.heights.fill(NaN); assert.ok(result.copyLevel(l.id).heights.every(Number.isFinite));
  }
  assert.ok(Object.isFrozen(result.bounds.center));
  assert.throws(() => result.copyLevel('unknown'));
});

test('ridge cannot disappear outside its positional certificate and full domain is bounded', () => {
  const heights = new Float32Array(17 ** 2); heights[8 * 17 + 7] = 20;
  const result = createRegularGridLods({ cells: 16, spacing: 2, heights });
  const fine = result.copyLevel('stride-1');
  for (const level of result.levels) {
    const coarse = result.copyLevel(level.id);
    for (let z = 0; z <= 16; z += .25) for (let x = 0; x <= 16; x += .25) {
      const a = sample(fine, x, z), b = sample(coarse, x / level.stride, z / level.stride);
      assert.ok(Math.abs(a - b) <= level.errorMeters);
      const c = result.bounds.center;
      assert.ok(Math.hypot(x * 2 - 16, a - c.y, z * 2 - 16) <= result.bounds.radius);
    }
  }
  assert.ok(result.levels[1].errorMeters >= 20);
  const policy = createGeometryLodPolicy(result.levels), v = { position: { x: 0, y: 10, z: -100 },
    forward: { x: 0, y: 0, z: 1 }, verticalFovDeg: 90, outputHeight: 1000, near: .1 };
  assert.equal(policy.select({ bounds: result.bounds, views: [v] }).id, 'stride-1');
  v.position.z = -1e6;
  assert.equal(policy.select({ bounds: result.bounds, views: [v] }).id, 'stride-16');
});

test('random signed nonplanar fields satisfy every coarse error bound between vertices', () => {
  let seed = 7;
  const rnd = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32);
  for (let pass = 0; pass < 12; pass++) {
    const heights = Float32Array.from({ length: 81 }, () => (rnd() - .5) * 100);
    const result = createRegularGridLods({ cells: 8, spacing: 1, heights });
    const fine = result.copyLevel('stride-1');
    for (const level of result.levels.slice(1)) {
      const coarse = result.copyLevel(level.id);
      for (let i = 0; i < 1000; i++) {
        const x = rnd() * 8, z = rnd() * 8;
        assert.ok(Math.abs(sample(fine, x, z) - sample(coarse, x / level.stride, z / level.stride)) <= level.errorMeters);
      }
    }
  }
});

test('unsupported grids and malformed numeric data reject before LOD cooking', () => {
  const base = { cells: 2, spacing: 1, heights: new Float32Array(9) };
  for (const patch of [{ cells: 3 }, { cells: 1024 }, { spacing: 0 }, { spacing: Infinity },
    { spacing: 5000 }, { spacing: Number.MIN_VALUE }, { spacing: 1e-7 },
    { heights: new Float64Array(9) }, { heights: new Float32Array(8) },
    { heights: Float32Array.from({ length: 9 }, () => NaN) }])
    assert.throws(() => createRegularGridLods({ ...base, ...patch }));
});

test('maximum grid, diagonal ownership, cancellation and minimum-scale corners stay bounded', () => {
  const maximum = createRegularGridLods({ cells: 512, spacing: 16,
    heights: Float32Array.from({ length: 513 ** 2 }, (_, i) => i % 2 ? -1e7 : 1e7) });
  assert.equal(maximum.levels.length, 10);
  assert.equal(maximum.levels[0].triangleCount, 524288);
  const fields = [Float32Array.from({ length: 9 }, (_, i) => (i % 3) * Math.floor(i / 3)),
    Float32Array.from({ length: 9 }, (_, i) => 1e6 + (i % 3 - 1) * .0625),
    Float32Array.from([1e7, 1e-30, -1e7, -1e-30, 0, 1e-30, -1e7, 1e-30, 1e7])];
  for (const heights of fields) {
    const result = createRegularGridLods({ cells: 2, spacing: 1e-6, heights });
    const fine = result.copyLevel('stride-1'), coarse = result.copyLevel('stride-2');
    for (let z = 0; z <= 2; z += .125) for (let x = 0; x <= 2; x += .125)
      assert.ok(Math.abs(sample(fine, x, z) - sample(coarse, x / 2, z / 2)) <= coarse.errorMeters);
  }
  const saddle = createRegularGridLods({ cells: 2, spacing: 1, heights: fields[0] });
  assert.equal(sample(saddle.copyLevel('stride-2'), .5, .5), 0);
  const tiny = createRegularGridLods({ cells: 1, spacing: 1e-6, heights: new Float32Array(4) });
  assert.ok(tiny.bounds.radius >= Math.SQRT2 * .5e-6);
});

test('retained actual frame217 grid reproduces certificates and cumulative nonmonotone errors', () => {
  const meta = JSON.parse(readFileSync(new URL('../docs/evidence/regular-grid-lod-frame217-20261105.json', import.meta.url)));
  const raw = gunzipSync(readFileSync(new URL('../docs/evidence/regular-grid-lod-frame217-20261105.f32.gz', import.meta.url)));
  assert.equal(createHash('sha256').update(raw).digest('hex'), meta.heightSha256);
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const heights = Float32Array.from({ length: raw.length / 4 }, (_, i) => view.getFloat32(i * 4, true));
  const result = createRegularGridLods({ cells: meta.cells, spacing: meta.spacing, heights });
  assert.deepEqual(result.levels, meta.levels); assert.deepEqual(result.bounds, meta.bounds);
  assert.ok(result.levels.some((level, i) => i && level.maximumVertexDeviation < result.levels[i - 1].maximumVertexDeviation));
  for (let i = 1; i < result.levels.length; i++)
    assert.ok(result.levels[i].errorMeters >= result.levels[i - 1].errorMeters);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';

const context = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/ray-dof-reduce.js', import.meta.url), 'utf8'), context);
export const reduceSource = context.window.EngineShaderChunks.webgpuRay.createRayDofReduceWGSL();

// Independent area-integral specification, not a shader execution test.
export function reduceOracle(width, height, sample) {
  const w = Math.max(1, Math.floor(width / 2)), h = Math.max(1, Math.floor(height / 2));
  const result = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const lo = [x * width / w, y * height / h], hi = [(x + 1) * width / w, (y + 1) * height / h];
    const color = [0, 0, 0, 0], radii = [0, 0]; let area = 0, taps = 0;
    for (let sy = 0; sy < height; sy++) for (let sx = 0; sx < width; sx++) {
      const weight = Math.max(0, Math.min(sx + 1, hi[0]) - Math.max(sx, lo[0])) *
        Math.max(0, Math.min(sy + 1, hi[1]) - Math.max(sy, lo[1]));
      if (!weight) continue;
      const value = sample(sx, sy); area += weight; taps++;
      for (let c = 0; c < 4; c++) color[c] += value.color[c] * weight;
      for (let c = 0; c < 2; c++) radii[c] = Math.max(radii[c], value.radii[c]);
    }
    result.push({ color: color.map(v => v / area), radii, taps });
  }
  return result;
}

test('DOF reducer has four explicit per-view planes and bounded area taps', () => {
  for (let i = 0; i < 8; i++) assert.equal((reduceSource.match(new RegExp(`@binding\\(${i}\\)`, 'g')) || []).length, 1);
  assert.equal((reduceSource.match(/texture_storage_2d<rgba16float, write>/g) || []).length, 4);
  assert.match(reduceSource, /y < 3u/); assert.match(reduceSource, /x < 3u/);
  assert.match(reduceSource, /radii = max\(radii, textureLoad\(radiusIn, p, 0\).xy\)/);
  assert.match(reduceSource, /sourceSize > vec2u\(65535u\)/);
  assert.match(reduceSource, /if \(any\(upper <= lower\)\) \{ continue; \}/);
  assert.doesNotMatch(reduceSource, /sampler|uniform|traceScene|uCam|textureSample/);
});

test('retained exact-source GPU outputs match the independent area specification', () => {
  const base = new URL('../docs/evidence/dof-reduce-20261107/', import.meta.url);
  const report = JSON.parse(readFileSync(new URL('report.json', base), 'utf8'));
  assert.equal(readFileSync(new URL('reduce.wgsl', base), 'utf8'), reduceSource);
  assert.equal(createHash('sha256').update(reduceSource).digest('hex'), report.sourceSha256);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
  assert.deepEqual(report.cases.map(c => c.source), [[5, 3], [1, 9], [9, 1], [1, 1], [4, 4]]);
  for (const entry of report.cases) {
    const [width, height] = entry.source, [w, h] = entry.target;
    assert.equal(entry.omittedDispatchPoison, true); assert.equal(entry.planes, 4);
    for (let plane = 0; plane < 4; plane++) {
      const expected = reduceOracle(width, height, (x, y) => ({
        color: [x + width * y + plane, 8 + plane, 2, 0.25],
        radii: [x === width - 1 ? 32 : 0, y === height - 1 ? 16 : 0],
      }));
      const bytes = readFileSync(new URL(`${width}x${height}-plane${plane}.bin`, base));
      assert.equal(bytes.length, h * 256);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const reference = plane === 3 ? [...expected[y * w + x].radii, 0, 0] : expected[y * w + x].color;
        for (let c = 0; c < 4; c++) {
          const actual = decodeHalf(bytes.readUInt16LE(y * 256 + x * 8 + c * 2));
          assert.ok(Math.abs(actual - reference[c]) <= Math.max(.001, Math.abs(reference[c]) / 1000));
        }
      }
    }
  }
});

test('odd dimensions retain trailing impulses and full-resolution maximum radii', () => {
  const result = reduceOracle(5, 3, (x, y) => ({ color: [x === 4 && y === 2 ? 15 : 0, 0, 0, 0], radii: [x === 4 ? 32 : 0, y === 2 ? 16 : 0] }));
  assert.equal(result.length, 2);
  assert.deepEqual(result[0].color, [0, 0, 0, 0]);
  assert.equal(result[1].color[0], 2);
  assert.deepEqual(result[1].radii, [32, 16]);
  assert.ok(result.every(p => p.taps <= 9));
});

test('degenerate and odd dimensions preserve constant premultiplied HDR and mean energy', () => {
  for (const [w, h] of [[1, 1], [1, 9], [9, 1], [3, 3], [7, 5], [16, 8]]) {
    const constant = reduceOracle(w, h, () => ({ color: [8, 2, 1, 0.25], radii: [24, 32] }));
    for (const p of constant) {
      for (const [i, expected] of [8, 2, 1, 0.25].entries()) assert.ok(Math.abs(p.color[i] - expected) < 1e-12);
      assert.deepEqual(p.radii, [24, 32]); assert.ok(p.taps <= 9);
    }
    const values = reduceOracle(w, h, (x, y) => ({ color: [x + y * w, 0, 0, 1], radii: [0, 0] }));
    const mean = values.reduce((s, p) => s + p.color[0], 0) / values.length;
    assert.ok(Math.abs(mean - (w * h - 1) / 2) < 1e-12);
  }
});

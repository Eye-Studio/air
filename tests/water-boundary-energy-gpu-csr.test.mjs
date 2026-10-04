import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareBoundaryEnergyGpuCsr as prepare } from '../engine/water/boundary-energy-gpu-csr.mjs';

const physical = { spacing: .008, epsilon: .05, gammaFV: .0728, gammaFB: .031, gammaBV: .092, gammaBF: .047 };
const pack = p => Float64Array.from(p.flatMap(v => [...v, 0]));
const empty = new Float64Array();
const f = Math.fround;
function gpuInside(p, i, j, h, association) {
  const square = [0, 1, 2].map(k => { const d = f(p[i * 4 + k] - p[j * 4 + k]); return f(d * d); });
  const dot = association ? f(square[0] + f(square[1] + square[2])) : f(f(square[0] + square[1]) + square[2]);
  return f(f(Math.sqrt(dot)) / h) < 1;
}

test('GPU staging uses owned f32 positions before neighbor admission and a distinct count ABI', () => {
  const F = pack([[.00100000001, .002, 0]]), B = pack([[0, -.003, 0]]);
  const stage = prepare(F, B, physical);
  assert.equal(stage.positions[0], f(F[0]));
  F[0] = 9;
  assert.notEqual(stage.positions[0], 9);
  assert.deepEqual([...stage.uniform.slice(0, 4)], [1, 1, 8_000_000, 0]);
  assert.equal(stage.uniform.byteLength, 64);
  assert.ok(stage.admissionSupport > stage.kernelSupport);
  assert.equal(stage.offsets[2], stage.neighbors.length);
});

test('near-support f32 shader pairs are conservatively resident at both dot associations', () => {
  for (const spacing of [5e-10, 1e-8, .008, .125, 1]) {
    const h = f(3 * f(spacing));
    const offset = Math.min(4000, h * 1e8);
    const centers = [[0, 0, 0], [offset, 0, 0], [-offset, 0, 0]];
    const points = [];
    for (const c of centers) {
      points.push(c);
      for (const scale of [1 - 2 ** -22, 1, 1 + 2 ** -22]) {
        points.push([c[0] + h * scale, c[1], c[2]]);
        points.push([c[0] + h * scale / Math.sqrt(3), h * scale / Math.sqrt(3), h * scale / Math.sqrt(3)]);
      }
    }
    const stage = prepare(pack(points.slice(0, 10)), pack(points.slice(10)), { ...physical, spacing });
    const n = stage.countF + stage.countB;
    for (let i = 0; i < n; i++) {
      const row = stage.neighbors.subarray(stage.offsets[i], stage.offsets[i + 1]);
      for (let j = 0; j < n; j++) for (const association of [false, true]) {
        if (gpuInside(stage.positions, i, j, stage.kernelSupport, association))
          assert.ok(row.includes(j), `missing ${spacing} pair ${i}->${j}`);
      }
    }
  }
});

test('normal-range policy and private whole-operation budgets reject unsupported inputs', () => {
  const F = pack([[0, 0, 0]]);
  assert.throws(() => prepare(F, empty, { ...physical, spacing: 1e-12 }), /derived range/);
  assert.throws(() => prepare(F, empty, { ...physical, epsilon: 1e-30 }), /derived range/);
  assert.throws(() => prepare(pack([[4000, 0, 0]]), empty,
    { ...physical, spacing: 5e-10 }), /grid index/);
  assert.throws(() => prepare(pack([[4096.00001, 0, 0]]), empty, physical), /positions/);
  assert.throws(() => prepare(pack([[NaN, 0, 0]]), empty, physical), /positions/);
  assert.throws(() => prepare(F, empty, physical, { countF: -1 }), /count/);
  assert.throws(() => prepare(F, F, physical, { maxEdges: 1 }), /edge budget/);
  assert.throws(() => prepare(F, F, physical, { maxVisits: 1 }), /visit budget/);
  assert.throws(() => prepare(F, empty, physical, { maxEdges: 0 }), /edge budget/);
  assert.throws(() => prepare(new Float32Array(65537 * 4), empty, physical), /count/);
  const zero = prepare(empty, empty, physical);
  assert.deepEqual([...zero.offsets], [0]);
  assert.equal(zero.neighbors.length, 0);
});

test('rounded-support witness is retained even outside the exact shader radius', () => {
  const stage = prepare(pack([[0, 0, 0]]), pack([
    [.0030718401540070772, .0035519301891326904, .023536091670393944],
  ]), physical);
  assert.ok(Math.hypot(...stage.positions.slice(4, 7)) > stage.kernelSupport);
  assert.ok(gpuInside(stage.positions, 0, 1, stage.kernelSupport, false));
  assert.deepEqual([...stage.neighbors], [0, 1, 0, 1]);
  assert.doesNotThrow(() => prepare(pack([[0, 0, 0]]), empty,
    { ...physical, spacing: 9.804014544645412e-11 }));
});

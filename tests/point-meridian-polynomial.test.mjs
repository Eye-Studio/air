import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { qualifyPointMeridian } from '../tools/point-meridian-qualification.mjs';
import { buildPointMeridianPolynomial as build } from '../tools/point-meridian-polynomial.mjs';

function frame() {
  const f = new Float32Array(32);
  f.set([2, -3, 4, 32]); f.set([1, -2, 3, 5], 4);
  f.set([-2, 1, 1, 5], 8); f.set([1, 2, -1], 12);
  f[18] = 10; f[20] = -1; f[21] = 2;
  return f;
}
const contains = (range, x) => assert.ok(range[0] <= x && x <= range[1], `${x} outside ${range}`);

test('unmerged lists preserve exact signed factors and count x20/h61', () => {
  const r = build(frame(), [3, 5, -2], [1, -1, 2], 0, 8);
  assert.deepEqual([r.x.termCount, r.x.multiplicationCount, r.x.additionCount, r.x.operationCount], [9, 12, 8, 20]);
  assert.deepEqual([r.h.termCount, r.h.multiplicationCount, r.h.additionCount, r.h.operationCount], [19, 43, 18, 61]);
  assert.deepEqual(r.x.terms[1], { sign: -1, factors: ['frame[4]', 'frame[0]'], degree: 2, multiplicationCount: 1, tDegree: 0 });
  assert.deepEqual(r.h.terms[0].factors, ['frame[21]', 'frame[3]']);
  assert.equal(r.x.terms.filter(t => t.tDegree).length, 3);
  assert.equal(r.h.terms.filter(t => t.tDegree).length, 6);
  const zero = frame(); zero.fill(0, 4, 7);
  assert.equal(build(zero, [0, 0, 0], [1, 0, 0], 0, 1).x.operationCount, 20);
  for (const k of ['compilerOperationBoundProven', 'f32ErrorBudgetAsserted', 'ftzBudgetAsserted', 'portableWgslCertificate', 'canRejectRay', 'performanceAccepted']) assert.equal(r[k], false);
});

test('independent literal integer-valued evaluations and absolute monomial sums are enclosed', () => {
  const f = frame(), ro = [3, 5, -2], rd = [1, -1, 2];
  for (const t of [0, 0.5, 2, 8]) {
    const r = build(f, ro, rd, t, t), q = ro.map((v, i) => v - f[i] + rd[i] * t);
    const dot = off => q.reduce((s, v, i) => s + v * f[off + i], 0);
    contains(r.x.endpoints[0].value, dot(4));
    contains(r.h.endpoints[0].value, f[21] * (f[3] + dot(12)) - f[20] * dot(8));
    const base = ro.map((v, i) => Math.abs(v) + Math.abs(f[i]) + Math.abs(rd[i]) * t);
    const mx = base.reduce((s, v, i) => s + Math.abs(f[4 + i]) * v, 0);
    const mh = Math.abs(f[21] * f[3]) + base.reduce((s, v, i) => s + (Math.abs(f[21] * f[12 + i]) + Math.abs(f[20] * f[8 + i])) * v, 0);
    contains(r.x.endpoints[0].absoluteMonomialSum, mx); contains(r.h.endpoints[0].absoluteMonomialSum, mh);
  }
});

test('owned immutable output and invalid/sparse/shared inputs', () => {
  const f = frame(), before = f.slice(), ro = [0, 0, 0];
  const r = build(f, ro, [1, 0, 0], 0, 1);
  assert.deepEqual(f, before); f[4] = 99; ro[0] = 99;
  assert.equal(r.input.frame[4], 1); assert.equal(r.input.origin[0], 0);
  assert.ok(Object.isFrozen(r.h.terms[0].factors)); assert.ok(Object.isFrozen(r.x.coefficients.A));
  assert.throws(() => build(Array(32), [0, 0, 0], [1, 0, 0], 0, 1));
  assert.throws(() => build(frame(), [0.1, 0, 0], [1, 0, 0], 0, 1));
  assert.throws(() => build(frame(), [0, 0, 0], [0, 0, 0], 0, 1));
  assert.throws(() => build(frame(), [0, 0, 0], [1, 0, 0], 1, 0));
  assert.throws(() => build(new Float32Array(new SharedArrayBuffer(128)), [0, 0, 0], [1, 0, 0], 0, 1));
});

test('pinned retained inputs agree numerically with the existing F64 affine model', () => {
  const fixture = JSON.parse(readFileSync(new URL('../docs/evidence/point-meridian-qualification-20261107/inputs.json', import.meta.url)));
  const bytes = Buffer.alloc(128); fixture.frameWords.forEach((v, i) => bytes.writeUInt32LE(v, i * 4));
  const sha = b => createHash('sha256').update(b).digest('hex');
  assert.equal(sha(bytes), '2bdcf6911a87caddd9a6218b1f9d9e2c7cc0f258d86c9599e0171fbb5674cf22');
  const f = Float32Array.from({ length: 32 }, (_, i) => bytes.readFloatLE(i * 4));
  const args = verifiedEvidence(new URL('../docs/evidence/solar-root-arguments-20261107/', import.meta.url)).get('arguments.bin');
  assert.equal(args.length, 176);
  assert.equal(sha(args), '63e56f801f2b851b82ca711690c7e55554991a2e88f8b623d5309bf559cfa4fc');
  for (let i = 0; i < 2; i++) {
    const a = Array.from({ length: 22 }, (_, j) => args.readFloatLE(i * 88 + j * 4));
    const p = build(f, a.slice(0, 3), a.slice(3, 6), a[20], a[21]);
    const model = qualifyPointMeridian(f, a.slice(0, 3), a.slice(3, 6), a[20], a[21]);
    for (const name of ['x', 'h']) for (const [j, key] of ['A', 'B'].entries()) {
      const range = p[name].coefficients[key];
      // Agreement of differently ordered F64 evaluations is not a shader theorem.
      assert.ok(Math.abs((range[0] + range[1]) / 2 - model[name][j]) < 1e-8 * Math.max(1, Math.abs(model[name][j])));
    }
    assert.equal(p.x.operationCount, 20); assert.equal(p.h.operationCount, 61);
  }
});

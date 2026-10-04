import test from 'node:test';
import assert from 'node:assert/strict';
import { surfaceEnergyBoundaryReference as oracle } from '../engine/water/surface-energy-boundary-reference.mjs';

const settings = { spacing: .008, epsilon: .05,
  gammaFV: .0728, gammaFB: .031, gammaBV: .092, gammaBF: .047 };
const rest = Math.fround(settings.spacing) ** 3;
const F = new Float64Array([0, .008, 0, 7, .011, .009, -.003, -7]);
const B = new Float64Array([.004, 0, .002, 42, -.006, -.003, .001, -42]);
const volumesF = new Float64Array([rest, .8 * rest]);
const volumesB = new Float64Array([.375 * rest, .11 * rest]);
const close = (a, b, tol = 1e-15) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);

// Independent scalar quadrature, using spacing-unit distances and no force helpers.
function scalar(f, b, vf, vb, options) {
  const s = Math.fround(options.spacing), e = Math.fround(options.epsilon);
  const p = [...Array.from({ length: vf.length }, (_, i) => ({ xyz: f.slice(i * 4, i * 4 + 3), v: vf[i], phase: 0 })),
    ...Array.from({ length: vb.length }, (_, i) => ({ xyz: b.slice(i * 4, i * 4 + 3), v: vb[i], phase: 1 }))];
  let total = 0;
  for (const a of p) {
    const density = [0, 0];
    for (const q of p) {
      const t = Math.hypot(...a.xyz.map((x, k) => x - q.xyz[k])) / s;
      const shape = t >= 3 ? 0 : t < 1.5 ? 1 - 2 * t * t / 3 + 2 * t ** 3 / 9 : 2 * (1 - t / 3) ** 3;
      density[q.phase] += q.v * 8 * shape / (27 * Math.PI * s ** 3);
    }
    const g = c => Math.sqrt(Math.max(c, 0) ** 2 + e ** 2) - e;
    total += Math.PI / (4 * s) * a.v * (Math.fround(options[a.phase ? 'gammaBV' : 'gammaFV']) * g(1 - density[0] - density[1])
      + Math.fround(options[a.phase ? 'gammaBF' : 'gammaFB']) * g(density[1 - a.phase]));
  }
  return total;
}

test('unequal solid/fluid volumes differentiate independently expressed scalar energy', () => {
  for (const o of [settings, ...['gammaFV', 'gammaFB', 'gammaBV', 'gammaBF'].map(key => ({ ...settings,
    gammaFV: 0, gammaFB: 0, gammaBV: 0, gammaBF: 0, [key]: settings[key] }))]) {
    const result = oracle(F, B, { ...o, volumesF, volumesB });
    close(result.energy, scalar(F, B, volumesF, volumesB, o), 1e-18);
    for (const [p, force, phase] of [[F, result.forceF, 0], [B, result.forceB, 1]]) {
      for (let i = 0; i < p.length; i++) {
        if (i % 4 === 3) { assert.equal(force[i], 0); continue; }
        const plus = p.slice(), minus = p.slice(), h = 1e-7;
        plus[i] += h; minus[i] -= h;
        const energies = phase ? [scalar(F, plus, volumesF, volumesB, o), scalar(F, minus, volumesF, volumesB, o)]
          : [scalar(plus, B, volumesF, volumesB, o), scalar(minus, B, volumesF, volumesB, o)];
        close(force[i], -(energies[0] - energies[1]) / (2 * h), 2e-11);
      }
    }
    result.netForce.forEach(v => close(v, 0, 1e-18));
    result.torque.forEach(v => close(v, 0, 1e-20));
  }
});

test('coincident split quadrature preserves energy, fluid force and total solid reaction', () => {
  const base = oracle(F, B, { ...settings, volumesF, volumesB });
  const splitB = new Float64Array([...B.slice(0, 4), ...B.slice(0, 4), ...B.slice(4)]);
  const splitVolumes = new Float64Array([volumesB[0] * .25, volumesB[0] * .75, volumesB[1]]);
  const split = oracle(F, splitB, { ...settings, volumesF, volumesB: splitVolumes });
  close(split.energy, base.energy, 1e-18);
  split.forceF.forEach((v, i) => close(v, base.forceF[i], 1e-18));
  for (let k = 0; k < 3; k++) {
    close(split.forceB[k] + split.forceB[k + 4], base.forceB[k], 1e-18);
    close(split.forceB[k + 8], base.forceB[k + 4], 1e-18);
  }
});

test('explicit equal rest volumes preserve original energy and force exactly; w remains opaque', () => {
  const base = oracle(F, B, settings);
  const weighted = oracle(F, B, { ...settings, volumesF: new Float64Array(2).fill(rest), volumesB: new Float64Array(2).fill(rest) });
  assert.deepEqual(weighted, base);
  const changed = B.slice(); changed[3] = -100; changed[7] = 100;
  assert.deepEqual(oracle(F, changed, { ...settings, volumesF, volumesB }), oracle(F, B, { ...settings, volumesF, volumesB }));
});

test('invalid volume arrays reject without mutation or implicit mass interpretation', () => {
  const original = B.slice();
  for (const values of [[rest, rest], new Float64Array([rest]), new Float64Array([rest, 0]),
    new Float64Array([rest, -rest]), new Float64Array([rest, NaN]), new Float64Array([rest, Infinity]),
    new Float64Array([rest, 1e-40])]) {
    assert.throws(() => oracle(F, B, { ...settings, volumesB: values }), /volume/);
  }
  assert.deepEqual(B, original);
});

test('smallest finite separation does not divide by an underflowed distance', () => {
  const f = new Float64Array([0, 0, 0, 7]);
  const b = new Float64Array([Number.MIN_VALUE, 0, 0, -7]);
  const r = oracle(f, b, { ...settings, volumesB: new Float64Array([.375 * rest]) });
  assert.ok(Number.isFinite(r.energy));
  assert.ok(r.forceF.every(Number.isFinite));
  assert.ok(r.forceB.every(Number.isFinite));
  const coincident = b.slice(); coincident[0] = 0;
  close(r.energy, oracle(f, coincident, { ...settings, volumesB: new Float64Array([.375 * rest]) }).energy);
});

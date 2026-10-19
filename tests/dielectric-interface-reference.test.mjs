import test from 'node:test';
import assert from 'node:assert/strict';
import { referenceDielectricInterface as oracle, dielectricInterfaceCases }
  from '../tools/dielectric-interface-reference.mjs';

const close = (a, b, tolerance = 2e-14) => assert.ok(Math.abs(a - b) <= tolerance,
  `${a} != ${b} (tolerance ${tolerance})`);
const vectorClose = (a, b, tolerance) => a.forEach((x, i) => close(x, b[i], tolerance));
const input = (angle = 0, etaIncident = 1, etaTransmitted = 1.5) => ({
  direction: [Math.sin(angle), -Math.cos(angle), 0], normal: [0, 1, 0],
  etaIncident, etaTransmitted,
});

test('normal incidence: exact Fresnel energy, reflection and transmission', () => {
  const r = oracle(input());
  close(r.fresnel, 0.04);
  close(r.transmittance, 0.96);
  vectorClose(r.reflected, [0, 1, 0]);
  vectorClose(r.transmitted, [0, -1, 0]);
  assert.equal(r.tir, false);
});

test('reverse refracted path obeys reciprocity with explicitly swapped media', () => {
  for (const angle of [0, 0.1, 0.7, 1.4]) {
    const i = input(angle), r = oracle(i);
    const reverse = oracle({ direction: r.transmitted.map(x => -x),
      normal: i.normal.map(x => -x), etaIncident: 1.5, etaTransmitted: 1 });
    vectorClose(reverse.transmitted, i.direction.map(x => -x));
    close(reverse.fresnel, r.fresnel);
  }
});

test('critical boundary transmits tangentially; only above critical is TIR', () => {
  // Pythagorean components give an exactly represented critical sine of 0.6.
  const exact = oracle({ ...input(0, 5, 3), direction: [0.6, -0.8, 0] });
  assert.equal(exact.tir, false);
  vectorClose(exact.transmitted, [1, 0, 0]);
  assert.equal(exact.fresnel, 1);
  for (const delta of [-1e-8, 1e-8]) {
    const r = oracle(input(Math.asin(0.6) + delta, 5, 3));
    assert.equal(r.tir, delta > 0);
    assert.equal(r.transmitted === null, delta > 0);
  }
  const tir = oracle(input(1, 1.5, 1));
  assert.equal(tir.fresnel, 1);
  assert.equal(tir.transmittance, 0);
});

test('Brewster angle agrees with independent angular s-polarized formula', () => {
  const thetaI = Math.atan(1.5), thetaT = Math.PI / 2 - thetaI;
  const rs = Math.sin(thetaI - thetaT) / Math.sin(thetaI + thetaT);
  close(oracle(input(thetaI)).fresnel, rs * rs / 2);
});

test('grazing and matched indices have explicit finite limits', () => {
  for (const cosine of [1e-8, 1e-12, 0]) {
    const i = { ...input(), direction: [Math.sqrt(1 - cosine * cosine), -cosine, 0] };
    const r = oracle(i);
    assert.ok(Number.isFinite(r.fresnel));
    close(r.fresnel, 1, 1e-7);
    const matched = oracle({ ...i, etaTransmitted: 1 });
    assert.equal(matched.fresnel, 0);
    assert.equal(matched.transmittance, 1);
    vectorClose(matched.transmitted, i.direction);
  }
});

test('tiny-angle high-ratio refraction retains tangent lost by 1-cos squared', () => {
  const i = { ...input(0, 8, 0.125), direction: [1e-9, -1, 0] };
  assert.equal(1 - i.direction[1] ** 2, 0);
  const r = oracle(i);
  close(r.transmitted[0], 64e-9, 1e-22);
  assert.equal(r.tir, false);
});

test('independent Snell and reflection laws hold across media and angles', () => {
  for (const [ni, nt] of [[1, 1.5], [1.5, 1], [8, 0.125], [0.125, 8]]) {
    for (let step = 0; step < 90; step++) {
      const angle = step * Math.PI / 180;
      const r = oracle(input(angle, ni, nt));
      vectorClose(r.reflected, [Math.sin(angle), Math.cos(angle), 0]);
      assert.equal(r.tir, ni / nt * Math.sin(angle) > 1);
      if (!r.tir) close(ni * Math.sin(angle), nt * r.transmitted[0]);
      close(r.fresnel + r.transmittance, 1, 0);
    }
  }
});

test('finite positive extreme indices retain normal and grazing limits', () => {
  close(oracle(input(0, Number.MIN_VALUE, Number.MAX_VALUE)).fresnel, 1);
  const grazing = oracle({ ...input(0, Number.MIN_VALUE, Number.MAX_VALUE),
    direction: [1, 0, 0] });
  assert.equal(grazing.fresnel, 1);
  assert.equal(grazing.tir, false);
});

test('rejects invalid vectors, wrong-facing normals and invalid IORs', () => {
  for (const bad of [[NaN, -1, 0], [Infinity, 0, 0], [0, -2, 0], [0, 0, 0], [0, -1], null]) {
    for (const field of ['direction', 'normal']) {
      assert.throws(() => oracle({ ...input(), [field]: bad }));
    }
  }
  assert.throws(() => oracle({ ...input(), direction: [0, 1, 0] }), /incident medium/);
  for (const bad of [NaN, Infinity, -1, 0, '1', undefined]) {
    for (const field of ['etaIncident', 'etaTransmitted']) {
      assert.throws(() => oracle({ ...input(), [field]: bad }), /IOR/);
    }
  }
  assert.throws(() => oracle({ ...input(), direction: [0, -1.00003, 0] }), /unit/);
  vectorClose(oracle({ ...input(), direction: [0, -1.00001, 0] }).transmitted, [0, -1, 0]);
});

test('length admission accepts 1.000015 and rejects 1.00003 for both vectors', () => {
  for (const field of ['direction', 'normal']) {
    const sign = field === 'direction' ? -1 : 1;
    for (const quantize of [x => x, Math.fround]) {
      const admitted = { ...input(), [field]: [0, sign * quantize(1.000015), 0] };
      assert.deepEqual(oracle(admitted), oracle(input()));
      const rejected = { ...input(), [field]: [0, sign * quantize(1.00003), 0] };
      assert.throws(() => oracle(rejected), /unit/);
    }
  }
});

test('fixtures are fresh deterministic quantized inputs with separate GPU policy', () => {
  const cases = dielectricInterfaceCases();
  assert.deepEqual(cases, dielectricInterfaceCases());
  assert.equal(new Set(cases.map(c => c.name)).size, cases.length);
  for (const c of cases) {
    const { direction, normal, etaIncident, etaTransmitted } = c.input;
    for (const x of [...direction, ...normal, etaIncident, etaTransmitted]) {
      assert.equal(x, Math.fround(x));
    }
    assert.ok(etaIncident >= 0.125 && etaIncident <= 8);
    assert.ok(etaTransmitted >= 0.125 && etaTransmitted <= 8);
    assert.deepEqual(c.expected, oracle(c.input));
    const d = direction.map(x => x / Math.hypot(...direction));
    const n = normal.map(x => x / Math.hypot(...normal));
    const dn = d.reduce((sum, x, i) => sum + x * n[i], 0);
    const sinI2 = d.reduce((sum, x, i) => sum + (x - dn * n[i]) ** 2, 0);
    const eta2 = (etaIncident / etaTransmitted) ** 2;
    const margin = 128 * 2 ** -23 * Math.max(1, eta2);
    if (c.critical) {
      assert.equal(c.expectedStatus, 3);
      assert.ok(Math.abs(1 - eta2 * sinI2) <= margin);
    } else if (etaIncident !== etaTransmitted) {
      assert.ok(Math.abs(1 - eta2 * sinI2) > margin, c.name);
      assert.equal(c.expectedStatus, c.expected.tir ? 2 : 1);
    }
    close(Math.hypot(...c.expected.reflected), 1);
    if (c.expected.transmitted) close(Math.hypot(...c.expected.transmitted), 1);
    close(c.expected.fresnel + c.expected.transmittance, 1, 0);
    assert.ok(c.expected.fresnel >= 0 && c.expected.fresnel <= 1);
  }
  cases[0].input.direction[0] = 123;
  assert.equal(dielectricInterfaceCases()[0].input.direction[0], 0);
});



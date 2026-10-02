import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  beerAttenuation,
  dielectricInterface,
} from '../engine/water/dielectric-reference.mjs';

const close = (a, b, e = 1e-12) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b} ±${e}`);
const close3 = (a, b, e = 1e-12) => {
  assert.equal(a.length, 3);
  assert.equal(b.length, 3);
  for (let i = 0; i < 3; i++) close(a[i], b[i], e);
};
const unit = (v) => {
  const len = Math.hypot(...v);
  return [v[0] / len, v[1] / len, v[2] / len];
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (v) => Math.hypot(...v);

describe('dielectricInterface', () => {
  it('scaled arithmetic preserves subnormal directions and large IOR ratios', () => {
    const r = dielectricInterface([Number.MIN_VALUE, Number.MIN_VALUE, 0], [0, 1, 0], 1, 1);
    close(norm(r.transmission), 1);
    const huge = dielectricInterface([0, -1, 0], [0, 1, 0], Number.MAX_VALUE, Number.MAX_VALUE / 2);
    close(huge.fresnel, 1 / 9);
    const highRatio = dielectricInterface([0,-1,0], [0,1,0], 1e16, 1);
    close3(highRatio.transmission, [0,-1,0]);
    close(norm(highRatio.transmission), 1);
    assert.throws(() => dielectricInterface([0,-1,0], [0,1,0], 1e308, 1e-308), /ratio/);
  });
  it('normal incidence air→glass Fresnel is 0.04', () => {
    const r = dielectricInterface([0, 0, -1], [0, 0, 1], 1, 1.5);
    assert.equal(r.TIR, false);
    close(r.fresnel, 0.04);
    close3(r.reflection, [0, 0, 1]);
    assert.ok(r.transmission);
    close3(r.transmission, [0, 0, -1]);
  });

  it('normal incidence water→glass Fresnel matches ((n1-n2)/(n1+n2))^2', () => {
    const n1 = 1.333;
    const n2 = 1.5;
    const expected = ((n1 - n2) / (n1 + n2)) ** 2;
    const r = dielectricInterface([0, -2, 0], [0, 1, 0], n1, n2);
    assert.equal(r.TIR, false);
    close(r.fresnel, expected);
    close3(unit(r.reflection), [0, 1, 0]);
    close3(unit(r.transmission), [0, -1, 0]);
  });

  it('oblique incidence obeys Snell n1 sinθi = n2 sinθt', () => {
    const n1 = 1;
    const n2 = 1.5;
    const I = unit([0.3, -1, 0.1]);
    const Nout = [0, 1, 0];
    const r = dielectricInterface(I, Nout, n1, n2);
    assert.equal(r.TIR, false);
    assert.ok(r.transmission);

    const N = unit(Nout);
    // Oriented against incident: cosI = -dot(I, N) > 0 here.
    const cosI = -dot(I, N);
    const sinI = Math.sqrt(Math.max(0, 1 - cosI * cosI));
    const T = unit(r.transmission);
    const cosT = -dot(T, N);
    const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
    close(n1 * sinI, n2 * sinT, 1e-12);

    // Reflection: angle of incidence = angle of reflection.
    const R = unit(r.reflection);
    close(dot(I, N), -dot(R, N), 1e-12);
  });

  it('Fresnel is reversible across complementary angles', () => {
    const nA = 1;
    const nB = 1.5;
    const I = unit([0.55, -0.8, 0.2]);
    const N = [0, 1, 0];
    const forward = dielectricInterface(I, N, nA, nB);
    assert.equal(forward.TIR, false);
    assert.ok(forward.transmission);

    // Reverse ray along -T into the opposite medium.
    const T = unit(forward.transmission);
    const reverse = dielectricInterface(
      [-T[0], -T[1], -T[2]],
      N,
      nB,
      nA,
    );
    assert.equal(reverse.TIR, false);
    close(forward.fresnel, reverse.fresnel, 1e-12);
  });

  it('critical-angle TIR from glass into air', () => {
    const n1 = 1.5;
    const n2 = 1;
    const critical = Math.asin(n2 / n1);
    // Just above critical: TIR.
    const theta = critical + 1e-4;
    const I = [Math.sin(theta), -Math.cos(theta), 0];
    const r = dielectricInterface(I, [0, 1, 0], n1, n2);
    assert.equal(r.TIR, true);
    assert.equal(r.transmission, null);
    close(r.fresnel, 1);
    close(norm(r.reflection), 1, 1e-12);

    // Just below critical: transmits.
    const thetaOk = critical - 1e-4;
    const Iok = [Math.sin(thetaOk), -Math.cos(thetaOk), 0];
    const ok = dielectricInterface(Iok, [0, 1, 0], n1, n2);
    assert.equal(ok.TIR, false);
    assert.ok(ok.transmission);
    assert.ok(ok.fresnel < 1);
  });

  it('equal IOR is optically transparent including grazing', () => {
    const cases = [
      [0, -1, 0],
      [0.8, -0.2, 0.1],
      [1, -1e-15, 0],
    ];
    for (const dir of cases) {
      const r = dielectricInterface(dir, [0, 1, 0], 1.333, 1.333);
      assert.equal(r.TIR, false);
      close(r.fresnel, 0);
      assert.ok(r.transmission);
      close3(unit(r.transmission), unit(dir));
    }
  });

  it('orients outward normal against incident when hit from inside', () => {
    // Incident along +Y hitting a surface whose outward normal is +Y (from inside).
    const r = dielectricInterface([0, 1, 0], [0, 1, 0], 1.5, 1);
    assert.equal(r.TIR, false);
    close3(unit(r.reflection), [0, -1, 0]);
    assert.ok(r.transmission);
    close3(unit(r.transmission), [0, 1, 0]);
  });

  it('rejects sparse / non-finite / non-positive inputs without clamping', () => {
    assert.throws(() => dielectricInterface(new Array(3), [0, 1, 0], 1, 1.5), TypeError);
    assert.throws(() => dielectricInterface([0, 0, -1], new Array(3), 1, 1.5), TypeError);
    assert.throws(() => dielectricInterface([0, 0], [0, 1, 0], 1, 1.5), TypeError);
    assert.throws(() => dielectricInterface([0, 0, 0], [0, 1, 0], 1, 1.5), RangeError);
    assert.throws(() => dielectricInterface([0, 0, -1], [0, 0, 0], 1, 1.5), RangeError);
    assert.throws(() => dielectricInterface([0, 0, -1], [0, 1, 0], 0, 1.5), RangeError);
    assert.throws(() => dielectricInterface([0, 0, -1], [0, 1, 0], -1, 1.5), RangeError);
    assert.throws(() => dielectricInterface([0, 0, -1], [0, 1, 0], 1, 0), RangeError);
    assert.throws(() => dielectricInterface([0, 0, -1], [0, 1, 0], NaN, 1.5), RangeError);
    assert.throws(() => dielectricInterface([0, 0, -1], [0, 1, 0], 1, Infinity), RangeError);
    assert.throws(() => dielectricInterface([0, NaN, -1], [0, 1, 0], 1, 1.5), TypeError);
    const sparse = [];
    sparse.length = 3;
    sparse[0] = 0;
    sparse[2] = -1;
    assert.throws(() => dielectricInterface(sparse, [0, 1, 0], 1, 1.5), TypeError);
  });
});

describe('beerAttenuation', () => {
  it('matches exp(-c*d) and is path-additive', () => {
    const c = [0.2, 0.5, 1.25];
    const d1 = 0.4;
    const d2 = 1.1;
    const a1 = beerAttenuation(c, d1);
    const a2 = beerAttenuation(c, d2);
    const a12 = beerAttenuation(c, d1 + d2);
    close3(a1, [Math.exp(-0.2 * d1), Math.exp(-0.5 * d1), Math.exp(-1.25 * d1)]);
    close3(a12, [a1[0] * a2[0], a1[1] * a2[1], a1[2] * a2[2]]);
    close3(beerAttenuation(c, 0), [1, 1, 1]);
  });

  it('rejects invalid coeff/distance', () => {
    assert.throws(() => beerAttenuation(new Array(3), 1), TypeError);
    assert.throws(() => beerAttenuation([0, -0.1, 0], 1), RangeError);
    assert.throws(() => beerAttenuation([0, 0, NaN], 1), TypeError);
    assert.throws(() => beerAttenuation([0, 0, 0], -1), RangeError);
    assert.throws(() => beerAttenuation([0, 0, 0], NaN), RangeError);
    assert.throws(() => beerAttenuation([0, Infinity, 0], 1), TypeError);
  });
});

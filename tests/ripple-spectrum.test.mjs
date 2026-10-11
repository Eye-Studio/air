import test from 'node:test';
import assert from 'node:assert/strict';
import { createRippleSpectrum, deepWaterOmega, rippleAttenuation, RIPPLE_BANDS } from '../engine/water/ripple-spectrum.mjs';

const point = { x: 0.123, z: -0.217, timeSeconds: 0.41, footprintM: 0.012 };
const near = (a, b, tolerance = 1e-8) => assert.ok(Math.abs(a - b) < tolerance, `${a} != ${b}`);

test('finite settings, dispersion and local input validation', () => {
  for (const value of [NaN, Infinity, -Infinity, '1', null]) {
    for (const key of ['strength', 'windSpeedMps', 'windAngleRad', 'maxHeightM', 'g', 'rho', 'sigma']) {
      assert.throws(() => createRippleSpectrum({ [key]: value }), RangeError);
    }
    for (const key of ['x', 'z', 'timeSeconds', 'footprintM']) {
      assert.throws(() => createRippleSpectrum().sample({ ...point, [key]: value }), RangeError);
    }
  }
  for (const config of [{ strength: -1 }, { strength: 1.01 }, { windSpeedMps: -1 },
    { maxHeightM: 0.0011 }, { g: 0 }, { rho: -1 }, { sigma: 0 }, { g: 1e300 }, { g: 1e72 }]) {
    assert.throws(() => createRippleSpectrum(config), RangeError);
  }
  for (const key of ['x', 'z', 'timeSeconds', 'footprintM']) {
    assert.throws(() => createRippleSpectrum().sample({ ...point, [key]: 1e9 }), RangeError);
  }
  assert.throws(() => createRippleSpectrum().sample({ ...point, footprintM: -1 }), RangeError);
  assert.throws(() => deepWaterOmega(0), RangeError);
  near(deepWaterOmega(100), Math.sqrt(9.81 * 100 + 0.072 / 1000 * 100 ** 3));
  near(deepWaterOmega(100, { g: 2, rho: 900, sigma: 0.04 }), Math.sqrt(200 + 0.04 / 900 * 1e6));
});

test('immutable deterministic coefficients and exact calm', () => {
  const a = createRippleSpectrum(), b = createRippleSpectrum();
  assert.deepEqual(a.coefficients, b.coefficients);
  assert.deepEqual(a.sample(point), b.sample(point));
  assert.ok(RIPPLE_BANDS.length <= 8);
  assert.ok(RIPPLE_BANDS.every(band => band.wavelengthM >= 0.01 && band.wavelengthM <= 0.3));
  assert.ok(a.bounds.heightM <= 0.0005);
  assert.throws(() => { a.coefficients[0].phase = 0; }, TypeError);
  assert.throws(() => { a.settings.strength = 0; }, TypeError);
  for (const config of [{ strength: 0 }, { windSpeedMps: 0 }, { maxHeightM: 0 }]) {
    const calm = createRippleSpectrum(config);
    assert.deepEqual(calm.bounds, { heightM: 0, slope: 0, curvaturePerM: 0 });
    assert.deepEqual(calm.sample(point), { height: 0, gradient: [0, 0], hessian: [0, 0, 0] });
    assert.doesNotMatch(calm.wgslSource(), /sin\(|cos\(/);
  }
});

test('directional rotation and dispersion-driven time motion', () => {
  const a = createRippleSpectrum(), b = createRippleSpectrum({ windAngleRad: Math.PI / 2 });
  const p = { ...point, footprintM: 0 };
  const ar = a.sample(p), br = b.sample({ ...p, x: -p.z, z: p.x });
  near(ar.height, br.height);
  near(-ar.gradient[1], br.gradient[0]);
  near(ar.gradient[0], br.gradient[1]);
  assert.notEqual(ar.height, a.sample({ ...p, timeSeconds: p.timeSeconds + 0.1 }).height);
  assert.notEqual(ar.height, a.sample({ ...p, x: p.x + 0.01 }).height);
});

test('analytic gradient and Hessian hold footprint fixed', () => {
  const spectrum = createRippleSpectrum();
  for (const footprintM of [0, 0.006, 0.012, 0.05, 1]) {
    const p = { ...point, footprintM }, result = spectrum.sample(p), e = 1e-6;
    for (const [axis, index] of [['x', 0], ['z', 1]]) {
      const plus = spectrum.sample({ ...p, [axis]: p[axis] + e });
      const minus = spectrum.sample({ ...p, [axis]: p[axis] - e });
      near((plus.height - minus.height) / (2 * e), result.gradient[index], 1e-8);
      near((plus.gradient[0] - minus.gradient[0]) / (2 * e), result.hessian[index], 1e-6);
      near((plus.gradient[1] - minus.gradient[1]) / (2 * e), result.hessian[index + 1], 1e-6);
    }
  }
});

test('global height, Euclidean slope and Hessian operator bounds', () => {
  for (const strength of [0, 0.1, 0.6, 1]) for (const windSpeedMps of [0, 1, 4, 20, 1e308]) {
    for (const windAngleRad of [-2, 0, 1.5]) {
      const s = createRippleSpectrum({ strength, windSpeedMps, windAngleRad, maxHeightM: 0.001 });
      assert.ok(s.bounds.heightM <= 0.001);
      for (const x of [-4096, -2.1, 0, 0.13, 4096]) for (const timeSeconds of [-4096, 0, 0.4, 91, 4096]) {
        for (const footprintM of [0, 0.003, 0.01, 0.04, 1, 4096]) {
          const r = s.sample({ x, z: -x * 0.7, timeSeconds, footprintM });
          const [xx, xz, zz] = r.hessian;
          const radius = Math.hypot((xx - zz) * 0.5, xz);
          const operator = Math.max(Math.abs((xx + zz) * 0.5 + radius), Math.abs((xx + zz) * 0.5 - radius));
          assert.ok(Number.isFinite(r.height) && r.gradient.every(Number.isFinite) && r.hessian.every(Number.isFinite));
          assert.ok(Math.abs(r.height) <= s.bounds.heightM + 1e-15);
          assert.ok(Math.hypot(...r.gradient) <= s.bounds.slope + 1e-15);
          assert.ok(operator <= s.bounds.curvaturePerM + 1e-12);
        }
      }
    }
  }
});

test('per-band footprint attenuation is monotone, C1 and suppresses unresolved bands', () => {
  for (const b of createRippleSpectrum().coefficients) {
    let previous = 1;
    for (let i = 0; i <= 400; i++) {
      const value = rippleAttenuation(b.k, i / (100 * b.k));
      assert.ok(value >= 0 && value <= previous);
      previous = value;
    }
    assert.equal(rippleAttenuation(b.k, 0), 1);
    assert.equal(rippleAttenuation(b.k, 4 / b.k), 0);
    for (const edge of [1, 3]) {
      const e = 1e-5;
      const derivative = (rippleAttenuation(b.k, (edge + e) / b.k) - rippleAttenuation(b.k, (edge - e) / b.k)) / (2 * e);
      assert.ok(Math.abs(derivative) < 1e-5);
    }
  }
  assert.deepEqual(createRippleSpectrum().sample({ ...point, footprintM: 1 }),
    { height: 0, gradient: [0, 0], hessian: [0, 0, 0] });
});

test('WGSL contract emits shared f32 coefficients and matched scalar ordering without dependencies', () => {
  const s = createRippleSpectrum(), source = s.wgslSource('TestRipple');
  assert.equal(source, createRippleSpectrum().wgslSource('TestRipple'));
  assert.match(source, /fn TestRippleSample\(localXZ: vec2<f32>, timeSeconds: f32, footprintM: f32\) -> vec3<f32>/);
  assert.equal((source.match(/let phase =/g) || []).length, s.coefficients.length);
  for (const b of s.coefficients) for (const value of Object.values(b)) assert.ok(source.includes(`${value.toExponential(16)}f`));
  assert.match(source, /result\.y \+= d \* qx/);
  assert.match(source, /result\.z \+= d \* qz/);
  assert.match(source, /fn TestRippleSampleWithPhases/);
  assert.match(source, /phases\[0\]/);
  assert.match(source, /\(\(qx \* localXZ.x \+ qz \* localXZ.y\) -/);
  assert.doesNotMatch(source, /@group|@binding|texture|uTime|random|noise|waterSurface/);
  for (const prefix of ['_bad', 'bad_name', 'x;{}', '']) assert.throws(() => s.wgslSource(prefix), RangeError);
});

test('f64 phase anchors preserve physical phases across coherent local rebasing', () => {
  const s = createRippleSpectrum();
  for (const anchor of [{ x: 4096, z: -2867.2, timeSeconds: 4096 },
    { x: -4096, z: 2867.2, timeSeconds: -4096 }, { x: 0, z: 0, timeSeconds: 0 }]) {
    const phases = s.phasesAt(anchor);
    assert.ok(Object.isFrozen(phases));
    for (let i = 0; i < phases.length; i++) {
      const b = s.coefficients[i];
      const original = b.qx * anchor.x + b.qz * anchor.z - b.omega * anchor.timeSeconds + b.phase;
      near(Math.sin(phases[i]), Math.sin(original), 2e-7);
      near(Math.cos(phases[i]), Math.cos(original), 2e-7);
    }
  }
  assert.throws(() => s.phasesAt({ x: Infinity, z: 0, timeSeconds: 0 }), RangeError);
});

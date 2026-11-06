import test from 'node:test';
import assert from 'node:assert/strict';
import { POINT_ANGLE_LIMIT, pointAnglePolynomial, pointAngleMathWGSL } from '../shaders/webgpu/point-angle-math.mjs';

const coefficients = [-0.3333333432674408, 0.20000000298023224, -0.1428571492433548];
const f = Math.fround;
const MIN_NORMAL = 2 ** -126;
const MIN_SUBNORMAL = 2 ** -149;
const bits = new DataView(new ArrayBuffer(4));
function word(x) { bits.setFloat32(0, x); return bits.getUint32(0); }
function value(x) { bits.setUint32(0, x); return bits.getFloat32(0); }
function coefficientBound(r) {
  const a = Math.abs(r);
  return a ** 3 / (3 * 2 ** 25) + a ** 5 / (5 * 2 ** 26) + 3 * a ** 7 / (7 * 2 ** 26);
}

// A deliberately limited JS translation checks source control flow, not WGSL execution.
const sourceBody = pointAngleMathWGSL
  .replace(/fn pointBoundedAtan2\(y: f32, x: f32\) -> f32/, 'function candidate(y, x)')
  .replace(/\blet\b/g, 'const');
const sourceCandidate = new Function('abs', 'atan2', `${sourceBody}; return candidate;`)(Math.abs, Math.atan2);
const sourceRoute = new Function('abs', 'atan2', `${sourceBody}; return candidate;`)(Math.abs, () => 'fallback');

// Round-to-nearest, unfused Horner plus optional FTZ: neither is a portable GPU certificate.
function modeled(y, x, ftz = false) {
  const q = n => { const v = f(n); return ftz && Math.abs(v) < MIN_NORMAL ? v * 0 : v; };
  y = q(y); x = q(x);
  if (!(x > f(1e-20) && x < f(1e20) && Math.abs(y) <= q(x * f(1 / 16)))) return 'fallback';
  if (y === 0) return 0;
  const r = q(y / x), z = q(r * r);
  return q(r * q(1 + q(z * q(coefficients[0] + q(z * q(coefficients[1] + q(z * coefficients[2])))))));
}

test('exact F32 coefficient words and source polynomial match the CPU export', () => {
  assert.equal(POINT_ANGLE_LIMIT, 1 / 16);
  assert.deepEqual(coefficients.map(word), [0xbeaaaaab, 0x3e4ccccd, 0xbe124925]);
  for (const c of coefficients) {
    assert.equal(f(c), c);
    assert.ok(pointAngleMathWGSL.includes(String(c)));
  }
  assert.match(pointAngleMathWGSL, /let r = y \/ x;\s*let z = r \* r;/);
  assert.match(pointAngleMathWGSL, /return r \* \(1\.0 \+ z \* \(-0\.3333333432674408 \+ z \* \(0\.20000000298023224 \+ z \* -0\.1428571492433548\)\)\);/);
  for (let i = -1024; i <= 1024; i++) {
    const r = i / 16384;
    assert.equal(sourceCandidate(r, 1), pointAnglePolynomial(r));
  }
});

test('dense real-number comparison respects Taylor remainder plus coefficient rounding', t => {
  let maxError = 0;
  for (let i = -65536; i <= 65536; i++) {
    const r = i / 1048576;
    const error = Math.abs(pointAnglePolynomial(r) - Math.atan(r));
    const allowance = Math.abs(r) ** 9 / 9 + coefficientBound(r) + 8 * Number.EPSILON * Math.abs(r);
    assert.ok(error <= allowance, `r=${r}, error=${error}, allowance=${allowance}`);
    maxError = Math.max(maxError, error);
    if (r !== 0) assert.equal(pointAnglePolynomial(-r), -pointAnglePolynomial(r));
  }
  assert.ok(POINT_ANGLE_LIMIT ** 9 / 9 + coefficientBound(POINT_ANGLE_LIMIT) < 4.046e-12);
  t.diagnostic(`F64 sampled maximum absolute error=${maxError}; analytic exact-real bound=4.045064635982773e-12`);
});

test('dense unfused F32 model comparison, not an all-implementation bound', t => {
  let maxError = 0, maxUlps = 0;
  for (let i = -65536; i <= 65536; i++) {
    const y = f(i / 1048576);
    const got = modeled(y, 1);
    const expected = Math.atan2(y, 1);
    const error = Math.abs(got - expected);
    assert.ok(error <= Math.abs(expected) * 4e-7 + MIN_SUBNORMAL);
    maxError = Math.max(maxError, error);
    maxUlps = Math.max(maxUlps, Math.abs(word(got) - word(f(expected))));
  }
  t.diagnostic(`F32 unfused sampled maximum absolute error=${maxError}, rounded-oracle ULP distance=${maxUlps}`);
});

test('source guard is strict in x, inclusive at slope limit, and zero guard precedes division', () => {
  assert.match(pointAngleMathWGSL, /if \(x > 1\.0e-20 && x < 1\.0e20 && abs\(y\) <= x \* 0\.0625\) \{\s*if \(y == 0\.0\) \{ return 0\.0; \}\s*let r = y \/ x;/);
  assert.match(pointAngleMathWGSL, /\}\s*return atan2\(y, x\);\s*\}/);
  for (const x of [1e-20, 1e20, 0, -0, -1, Infinity, -Infinity, NaN]) {
    assert.equal(sourceRoute(0, x), 'fallback');
  }
  for (const sign of [-1, 1]) {
    assert.notEqual(sourceRoute(sign / 16, 1), 'fallback');
    assert.equal(sourceRoute(sign * value(word(1 / 16) + 1), 1), 'fallback');
  }
  assert.ok(Object.is(sourceCandidate(-0, 1), 0));
  assert.ok(Object.is(sourceCandidate(-0, -1), Math.atan2(-0, -1)));
  for (const boundary of [f(1e-20), f(1e20)]) {
    assert.equal(modeled(0, boundary), 'fallback');
  }
  assert.equal(modeled(0, value(word(f(1e-20)) + 1)), 0);
  assert.equal(modeled(0, value(word(f(1e20)) - 1)), 0);
});

test('seeded non-power-of-two denominators exercise F32 division rounding', t => {
  let seed = 0x414952, count = 0, maxError = 0;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let i = 0; i < 65536; i++) {
    const x = f((1 + random()) * 2 ** (Math.floor(random() * 131) - 66));
    const y = f(x * ((2 * random() - 1) / 16));
    const got = modeled(y, x);
    if (got === 'fallback') continue;
    count++;
    const expected = Math.atan2(y, x);
    const error = Math.abs(got - expected);
    assert.ok(error <= Math.abs(expected) * 4e-7 + MIN_SUBNORMAL);
    maxError = Math.max(maxError, error);
  }
  assert.ok(count > 65000);
  t.diagnostic(`F32 division samples=${count}, maximum absolute error=${maxError}`);
});

test('broad finite scales, signs and quadrants preserve fallback source behavior', () => {
  for (let exponent = -140; exponent <= 127; exponent += 3) {
    for (const sign of [-1, 1]) {
      const x = f(sign * 2 ** exponent);
      for (const ratio of [-16, -1, -0.06250001, -0.0625, -1e-15, 0, 1e-15, 0.0625, 0.06250001, 1, 16]) {
        const y = f(Math.abs(x) * ratio);
        if (sourceRoute(y, x) === 'fallback') {
          assert.ok(Object.is(sourceCandidate(y, x), Math.atan2(y, x)));
        }
        const got = modeled(y, x);
        if (got !== 'fallback') {
          const expected = Math.atan2(y, x);
          assert.ok(Math.abs(got - expected) <= Math.abs(expected) * 4e-7 + MIN_SUBNORMAL);
        }
      }
    }
  }
  for (const y of [NaN, Infinity, -Infinity]) assert.equal(sourceRoute(y, 1), 'fallback');
});

test('subnormal and signed-zero witnesses expose model limitations explicitly', () => {
  assert.equal(modeled(MIN_SUBNORMAL, 1), MIN_SUBNORMAL);
  assert.equal(modeled(MIN_SUBNORMAL, 1, true), 0);
  assert.equal(modeled(MIN_NORMAL, 2), MIN_NORMAL / 2);
  assert.equal(modeled(MIN_NORMAL, 2, true), 0);
  assert.ok(Object.is(modeled(-0, 1), 0));
  assert.ok(Object.is(Math.atan2(-0, 1), -0));
  // The guard constrains x, not the normality of y or of the quotient.
  assert.notEqual(modeled(MIN_SUBNORMAL, 1), 'fallback');
  assert.equal(modeled(MIN_SUBNORMAL, f(1e19)), 0);
});

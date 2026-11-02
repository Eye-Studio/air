import test from 'node:test';
import assert from 'node:assert/strict';
import { createBernsteinPatch as patch, addBernsteinPatches as add,
  multiplyBernsteinPatches as multiply, scaleBernsteinPatch as scale,
  evaluateBernsteinPatch as evaluate, boundBernsteinPatch as bound,
  restrictBernsteinPatch as restrict } from '../engine/terrain/bernstein-patch.mjs';

const make = (degreeX, degreeY, coefficients) => patch({ degreeX, degreeY, coefficients });
function near(actual, expected, tolerance = 2e-11) {
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`);
}
const points = [[0, 0], [1, 0], [0, 1], [1, 1], [.17, .83], [.5, .5]];

test('constant, y-major bilinear, square and smoothstep identities', () => {
  const constant = make(0, 0, [7]);
  const bilinear = make(1, 1, [2, 5, -2, 8]); // 2 + 3u - 4v + 7uv
  const square = make(2, 0, [0, 0, 1]);
  const smooth = make(3, 0, [0, 0, 1, 1]);
  for (const [u, v] of points) {
    near(evaluate(constant, u, v), 7);
    near(evaluate(bilinear, u, v), 2 + 3 * u - 4 * v + 7 * u * v);
    near(evaluate(square, u, v), u * u);
    near(evaluate(smooth, u, v), 3 * u * u - 2 * u ** 3);
  }
});

test('unequal-degree addition elevates both axes and preserves operands', () => {
  const a = make(1, 0, [0, 1]), b = make(0, 2, [0, 0, 1]);
  const result = add(a, b);
  assert.deepEqual(result, { degreeX: 1, degreeY: 2, coefficients: [0, 1, 0, 1, 1, 2] });
  assert.deepEqual(add(b, a), result);
  for (const [u, v] of points) near(evaluate(result, u, v), u + v * v);
  assert.deepEqual(a.coefficients, [0, 1]);
  const high = add(a, make(16, 16, new Array(289).fill(2)));
  for (const [u, v] of points) near(evaluate(high, u, v), 2 + u);
});

test('binomial-weight product and signed scale', () => {
  const u = make(1, 0, [0, 1]), oneMinusU = make(1, 0, [1, 0]);
  assert.deepEqual(multiply(u, oneMinusU).coefficients, [0, .5, 0]);
  const a = make(1, 1, [1, 2, 3, 7]), b = make(2, 1, [2, -1, 4, 8, 0, -2]);
  for (const [x, y] of points) {
    near(evaluate(multiply(a, b), x, y), evaluate(a, x, y) * evaluate(b, x, y));
    near(evaluate(scale(a, -3), x, y), -3 * evaluate(a, x, y));
  }
});

// Independent conversion: expand each Bernstein basis into monomial coefficients.
function factorial(n) { let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; }
const binomial = (n, k) => factorial(n) / (factorial(k) * factorial(n - k));
function monomials(p) {
  const terms = new Array(p.coefficients.length).fill(0), w = p.degreeX + 1;
  for (let y = 0; y <= p.degreeY; y++) for (let x = 0; x <= p.degreeX; x++) {
    for (let j = y; j <= p.degreeY; j++) for (let i = x; i <= p.degreeX; i++) {
      terms[j * w + i] += p.coefficients[y * w + x] * binomial(p.degreeX, x)
        * binomial(p.degreeX - x, i - x) * binomial(p.degreeY, y)
        * binomial(p.degreeY - y, j - y) * (-1) ** (i - x + j - y);
    }
  }
  return (u, v) => terms.reduce((sum, c, i) => sum + c * u ** (i % w) * v ** Math.floor(i / w), 0);
}

test('deterministic random polynomials agree with independent monomial formulas', () => {
  let seed = 0x5eed;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const randomPatch = () => {
    const x = Math.floor(random() * 5), y = Math.floor(random() * 5);
    return make(x, y, Array.from({ length: (x + 1) * (y + 1) }, () => 20 * random() - 10));
  };
  for (let trial = 0; trial < 40; trial++) {
    const a = randomPatch(), b = randomPatch(), fa = monomials(a), fb = monomials(b);
    const sum = add(a, b), product = multiply(a, b), scaled = scale(a, -.37), hull = bound(a);
    for (let sample = 0; sample < 15; sample++) {
      const u = random(), v = random(), av = fa(u, v), bv = fb(u, v);
      near(evaluate(a, u, v), av);
      near(evaluate(sum, u, v), av + bv);
      near(evaluate(product, u, v), av * bv);
      near(evaluate(scaled, u, v), -.37 * av);
      assert.ok(evaluate(a, u, v) >= hull.minimum - 1e-12 && evaluate(a, u, v) <= hull.maximum + 1e-12);
    }
  }
});

test('immutable detached plain objects, including ordinary structural inputs', () => {
  const coefficients = [1, 2, 3, 4], source = { degreeX: 1, degreeY: 1, coefficients };
  const p = patch(source);
  coefficients[0] = 900; source.degreeX = 0;
  assert.equal(Object.getPrototypeOf(p), Object.prototype);
  assert.equal(Object.getPrototypeOf(p.coefficients), Array.prototype);
  assert.ok(Object.isFrozen(p) && Object.isFrozen(p.coefficients));
  assert.notEqual(p.coefficients, coefficients);
  assert.deepEqual(p.coefficients, [1, 2, 3, 4]);
  assert.throws(() => { p.coefficients[0] = 2; }, TypeError);
  assert.throws(() => { p.degreeX = 0; }, TypeError);
  for (const result of [add(p, p), multiply(p, p), scale(p, 1), patch(p)]) {
    assert.ok(Object.isFrozen(result) && Object.isFrozen(result.coefficients));
    assert.notEqual(result.coefficients, p.coefficients);
  }
});

test('hull is raw coefficient range with explicit noncertified heuristic allowance', () => {
  const h = bound(make(2, 0, [0, 1, 0]));
  assert.equal(h.minimum, 0); assert.equal(h.maximum, 1);
  assert.equal(h.arithmeticCertified, false);
  assert.ok(Object.isFrozen(h) && Number.isFinite(h.arithmeticAllowanceMeters) && h.arithmeticAllowanceMeters > 0);
  assert.equal(bound(make(0, 0, [-8])).maximum, -8);
  assert.ok(bound(make(0, 0, [0])).arithmeticAllowanceMeters > 0);
  assert.ok(Number.isFinite(bound(make(0, 0, [Number.MAX_VALUE])).arithmeticAllowanceMeters));
});

test('reject malformed, sparse, inherited and accessor data without invoking getters', () => {
  const valid = { degreeX: 0, degreeY: 0, coefficients: [1] };
  for (const value of [null, undefined, [], 1, {}, Object.create(valid)]) assert.throws(() => patch(value));
  for (const value of [-1, 17, .5, NaN, Infinity, '1']) {
    assert.throws(() => patch({ ...valid, degreeX: value }));
    assert.throws(() => patch({ ...valid, degreeY: value }));
  }
  for (const coefficients of [[], [1, 2], new Array(1), new Float64Array([1]), [NaN], [Infinity], [-Infinity], ['1'], [undefined]]) {
    assert.throws(() => patch({ ...valid, coefficients }));
  }
  let calls = 0;
  for (const key of ['degreeX', 'degreeY', 'coefficients']) {
    const input = { ...valid };
    Object.defineProperty(input, key, { get() { calls++; return valid[key]; } });
    assert.throws(() => patch(input));
  }
  const accessor = [1]; Object.defineProperty(accessor, '0', { get() { calls++; return 1; } });
  assert.throws(() => patch({ ...valid, coefficients: accessor }));
  const inherited = new Array(1); Object.setPrototypeOf(inherited, { 0: 1 });
  assert.throws(() => patch({ ...valid, coefficients: inherited }));
  assert.equal(calls, 0);
  for (const operation of [p => add(p, valid), p => multiply(valid, p), p => scale(p, 1), p => evaluate(p, 0, 0), bound]) {
    assert.throws(() => operation(Object.create(valid)));
  }
});

test('parameter, degree, overflow and work caps; extreme finite endpoints', () => {
  const p = make(0, 0, [1]), huge = make(0, 0, [Number.MAX_VALUE]);
  for (const value of [NaN, Infinity, '1', null, undefined]) assert.throws(() => scale(p, value));
  for (const value of [-.1, 1.1, NaN, Infinity, '0', undefined]) {
    assert.throws(() => evaluate(p, value, 0)); assert.throws(() => evaluate(p, 0, value));
  }
  assert.throws(() => add(huge, huge), RangeError);
  assert.throws(() => multiply(huge, make(0, 0, [2])), RangeError);
  assert.throws(() => scale(huge, 2), RangeError);
  assert.throws(() => multiply(make(16, 0, new Array(17).fill(1)), make(1, 0, [1, 1])), RangeError);
  assert.throws(() => multiply(make(0, 16, new Array(17).fill(1)), make(0, 1, [1, 1])), RangeError);
  const max = make(16, 16, new Array(289).fill(1));
  assert.equal(multiply(max, p).coefficients.length, 289);
  near(evaluate(max, .3, .7), 1);
  const extreme = make(1, 0, [Number.MAX_VALUE, -Number.MAX_VALUE]);
  assert.equal(evaluate(extreme, 0, 0), Number.MAX_VALUE);
  assert.equal(evaluate(extreme, 1, 0), -Number.MAX_VALUE);
  assert.equal(evaluate(extreme, .5, .5), 0);
});

test('restriction agrees with independent mapped monomials on unequal-degree patches', () => {
  const rectangles = [
    { u0: .13, u1: .79, v0: .21, v1: .92 },
    { u0: 0, u1: .5, v0: .5, v1: 1 },
    { u0: .5, u1: 1, v0: 0, v1: .5 },
    { u0: 0, u1: 1, v0: 0, v1: 1 },
    { u0: .999, u1: 1, v0: .3, v1: .300001 },
  ];
  for (const [dx, dy] of [[0, 0], [0, 4], [3, 0], [2, 4], [4, 1], [3, 3]]) {
    const p = make(dx, dy, Array.from({ length: (dx + 1) * (dy + 1) }, (_, i) => ((i * 17) % 23) - 11));
    const original = monomials(p);
    for (const r of rectangles) {
      const q = restrict(p, r);
      assert.equal(q.degreeX, dx); assert.equal(q.degreeY, dy);
      for (let y = 0; y <= 10; y++) for (let x = 0; x <= 10; x++) {
        const u = x / 10, v = y / 10;
        near(evaluate(q, u, v), original(r.u0 + (r.u1 - r.u0) * u, r.v0 + (r.v1 - r.v0) * v));
      }
      assert.equal(bound(q).arithmeticCertified, false);
    }
  }
  const square = restrict(make(2, 0, [0, 0, 1]), { u0: .25, u1: .75, v0: 0, v1: 1 });
  assert.deepEqual(square.coefficients, [.0625, .1875, .5625]);
});

test('restriction keeps detached immutable ownership and full-domain coefficients', () => {
  const source = { degreeX: 1, degreeY: 2, coefficients: [1, 2, -3, 4, 5, -6] };
  const before = structuredClone(source), rectangle = { u0: 0, u1: 1, v0: 0, v1: 1 };
  const q = restrict(source, rectangle);
  assert.deepEqual(source, before); assert.deepEqual(q, before);
  assert.notEqual(q, source); assert.notEqual(q.coefficients, source.coefficients);
  assert.equal(Object.getPrototypeOf(q), Object.prototype);
  assert.ok(Object.isFrozen(q) && Object.isFrozen(q.coefficients));
  source.coefficients[0] = 99; rectangle.u0 = .2;
  assert.equal(q.coefficients[0], 1);
  assert.throws(() => { q.coefficients[0] = 3; }, TypeError);
  const max = make(16, 16, new Array(289).fill(7));
  const high = restrict(max, { u0: .2, u1: .8, v0: .1, v1: .6 });
  assert.equal(high.coefficients.length, 289);
  assert.equal(high.degreeX, 16); assert.equal(high.degreeY, 16);
  for (const [u, v] of points) near(evaluate(high, u, v), 7);
  const tiny = restrict(make(1, 0, [0, 1]), { u0: 0, u1: Number.MIN_VALUE, v0: 0, v1: 1 });
  assert.deepEqual(tiny.coefficients, [0, Number.MIN_VALUE]);
});

test('restriction composes into the same mapped polynomial', () => {
  const p = make(3, 2, [1, -2, 4, 7, 2, 8, -3, 1, -4, 0, 5, 2]);
  const first = { u0: .1, u1: .9, v0: .2, v1: .8 };
  const second = { u0: .3, u1: .7, v0: .1, v1: .6 };
  const q = restrict(restrict(p, first), second), original = monomials(p);
  for (const [u, v] of points) {
    near(evaluate(q, u, v), original(.1 + .8 * (.3 + .4 * u), .2 + .6 * (.1 + .5 * v)));
  }
});

test('restriction rejects invalid rectangles, inherited fields and accessors without calls', () => {
  const p = make(0, 0, [1]), valid = { u0: 0, u1: 1, v0: 0, v1: 1 };
  for (const r of [null, undefined, [], 1, {}, Object.create(valid),
    { ...valid, u0: -.1 }, { ...valid, u1: 1.1 }, { ...valid, v0: -.1 }, { ...valid, v1: 1.1 },
    { ...valid, u0: 1 }, { ...valid, u1: 0 }, { ...valid, v0: 1 }, { ...valid, v1: 0 },
    { ...valid, u0: .8, u1: .2 }, { ...valid, v0: .8, v1: .2 }]) assert.throws(() => restrict(p, r));
  let calls = 0;
  for (const key of Object.keys(valid)) {
    for (const value of [NaN, Infinity, -Infinity, '0', null, undefined]) {
      assert.throws(() => restrict(p, { ...valid, [key]: value }));
    }
    const missing = { ...valid }; delete missing[key];
    assert.throws(() => restrict(p, missing));
    Object.defineProperty(missing, key, { get() { calls++; return valid[key]; } });
    assert.throws(() => restrict(p, missing));
  }
  assert.equal(calls, 0);
  assert.throws(() => restrict(Object.create(p), valid));
  const badCoefficients = [1];
  Object.defineProperty(badCoefficients, '0', { get() { calls++; return 1; } });
  assert.throws(() => restrict({ degreeX: 0, degreeY: 0, coefficients: badCoefficients }, valid));
  assert.equal(calls, 0);
});

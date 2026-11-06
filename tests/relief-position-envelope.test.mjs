import test from 'node:test';
import assert from 'node:assert/strict';
import { boundReliefPositionF32 } from '../tools/relief-position-envelope.mjs';

const tiny = 2 ** -149, normal = 2 ** -126;
const ray = (origin, direction, minimumT, maximumT = minimumT) => ({ origin, direction, minimumT, maximumT });
function contains(box, axis, value) {
  assert.ok(Number.isFinite(value) && value >= box.minimum[axis] && value <= box.maximum[axis],
    `${value} outside [${box.minimum[axis]},${box.maximum[axis]}] axis ${axis}`);
}
function adjacent(value, up) {
  if (value === 0) return up ? tiny : -tiny;
  const view = new DataView(new ArrayBuffer(4)); view.setFloat32(0, value);
  view.setUint32(0, view.getUint32(0) + ((value > 0) === up ? 1 : -1));
  return view.getFloat32(0);
}
function rational(value) {
  const view = new DataView(new ArrayBuffer(4)); view.setFloat32(0, value);
  const bits = view.getUint32(0), exponent = bits >>> 23 & 255;
  return { n: BigInt((bits & 0x7fffff) + (exponent ? 0x800000 : 0)) * (bits >>> 31 ? -1n : 1n),
    e: exponent ? exponent - 150 : -149 };
}
function add(a, b) {
  const e = Math.min(a.e, b.e);
  return { n: (a.n << BigInt(a.e - e)) + (b.n << BigInt(b.e - e)), e };
}
const mul = (a, b) => ({ n: a.n * b.n, e: a.e + b.e });
function compare(a, b) {
  const e = Math.min(a.e, b.e), x = a.n << BigInt(a.e - e), y = b.n << BigInt(b.e - e);
  return x < y ? -1 : x > y ? 1 : 0;
}
// Independent exact dyadic oracle; no assumption that a JS mul-add is exact.
function brackets(exact, approximate) {
  let lower = Math.fround(approximate), upper = lower;
  for (let i = 0; compare(rational(lower), exact) > 0; i++) {
    assert.ok(i < 4, 'nearby lower F32 reference'); lower = adjacent(lower, false);
  }
  for (let i = 0; compare(rational(upper), exact) < 0; i++) {
    assert.ok(i < 4, 'nearby upper F32 reference'); upper = adjacent(upper, true);
  }
  return [lower, upper];
}
const flushChoices = value => value !== 0 && Math.abs(value) < normal ? [value, 0] : [value];
function exactSamples(input, parameters) {
  const result = boundReliefPositionF32(input);
  for (const t of parameters) for (let axis = 0; axis < 3; axis++) {
    for (const o of flushChoices(input.origin[axis])) for (const d of flushChoices(input.direction[axis])) for (const time of flushChoices(t)) {
      const product = mul(rational(d), rational(time));
      const exact = add(rational(o), product);
      for (const value of brackets(exact, o + d * time)) for (const flushed of flushChoices(value)) contains(result.positionBox, axis, flushed);
      for (const p of brackets(product, d * time)) for (const flushedProduct of flushChoices(p)) {
        for (const value of brackets(add(rational(o), rational(flushedProduct)), o + flushedProduct)) {
          for (const flushed of flushChoices(value)) contains(result.positionBox, axis, flushed);
        }
      }
    }
  }
  return result;
}

test('powers of two, exact integer positions, zero parameter and nonunit directions are enclosed', () => {
  const input = ray([8, -16, 0], [2, 4, -8], 4);
  const result = exactSamples(input, [4]);
  [16, 0, -32].forEach((v, axis) => contains(result.positionBox, axis, v));
  const zero = boundReliefPositionF32(ray([8, -16, 0], [2, 4, -8], 0));
  [8, -16, 0].forEach((v, axis) => contains(zero.positionBox, axis, v));
});

test('cancellation and F32 product-rounding residue cover both separate and contracted evaluation', () => {
  const d = 1 + 2 ** -23, t = 1 - 2 ** -23;
  const input = ray([-1, 1, -1024], [d, -d, 1024], t);
  const result = exactSamples(input, [t]);
  contains(result.positionBox, 0, -(2 ** -46));
  contains(result.positionBox, 0, 0);
  assert.ok(result.components[0].fusedRange[0] < 0);
  assert.ok(result.components[0].separateRange[1] >= 0);
});

test('large exponent gaps bracket exact directed results lost by ordinary F64 addition', () => {
  const input = ray([1, -1, 1e9], [-normal, normal, normal], 1);
  const result = exactSamples(input, [1]);
  assert.equal(input.origin[0] + input.direction[0], 1, 'F64 loses the tiny subtraction');
  contains(result.positionBox, 0, adjacent(1, false));
  contains(result.positionBox, 1, adjacent(-1, true));
  contains(result.positionBox, 2, adjacent(1e9, true));
});

test('directed rounding includes both neighbors at ties and non-ties, not only nearest', () => {
  for (const o of [2 ** -24, 2 ** -25, -(2 ** -24), -(2 ** -25)]) {
    const result = exactSamples(ray([o, -o, 0], [1, -1, 1], 1), [1]);
    contains(result.positionBox, 0, o > 0 ? adjacent(1, true) : adjacent(1, false));
  }
});

test('subnormal origins, directions, products, sums and parameter inputs include optional flushing', () => {
  for (const input of [ray([tiny, -tiny, 0], [1, 1, 1], 0),
    ray([0, 0, 0], [tiny, -tiny, tiny], 1e9),
    ray([0, 0, 0], [normal, -normal, 1], .5),
    ray([-normal, normal, 0], [adjacent(normal, true), -adjacent(normal, true), 1], 1),
    ray([0, 0, 0], [1e9, -1e9, 1], tiny),
    ray([0, 0, 0], [1, -1, 1], Number.MIN_VALUE, tiny)]) {
    const times = [Math.fround(input.minimumT), Math.fround(input.maximumT)];
    const result = exactSamples(input, times);
    for (const axis of [0, 1]) contains(result.positionBox, axis, 0);
  }
  const flushedDirection = boundReliefPositionF32(ray([0, 0, 0], [tiny, 0, 0], 1e9));
  contains(flushedDirection.positionBox, 0, tiny * 1e9);
  contains(flushedDirection.positionBox, 0, 0);
});

test('F64 interval endpoints expand outward, and positive subnormal parameter intervals include zero', () => {
  const input = ray([1, 2, 3], [-1, 2, 4], 1 + 2 ** -25, 1 + 3 * 2 ** -25);
  const result = boundReliefPositionF32(input);
  assert.ok(result.parameterRange[0] <= input.minimumT && result.parameterRange[1] >= input.maximumT);
  exactSamples(input, result.parameterRange);
  const tinyRange = boundReliefPositionF32(ray([0, 0, 0], [1e9, 0, 0], tiny * 2, tiny * 8));
  assert.equal(tinyRange.parameterRange[0], -0);
  contains(tinyRange.positionBox, 0, 0);
});

test('negative zero is copied, and zero sign is explicitly not constrained', () => {
  const input = ray([-0, 0, -0], [-0, 1, 0], -0, 0);
  const result = boundReliefPositionF32(input);
  assert.ok(Object.is(result.origin[0], -0)); assert.ok(Object.is(result.direction[0], -0));
  assert.ok(Object.is(result.interval[0], -0));
  assert.ok(Object.is(result.positionBox.minimum[0], -0));
  assert.ok(Object.is(result.positionBox.maximum[0], 0));
  assert.match(result.assumptions.join(' '), /zero sign is not constrained/);
});

test('dense finite bounded samples include directed dyadic and selected F64 fused evaluations', () => {
  const vectors = [[0, 1, -1], [Math.fround(.1), Math.fround(-.3), Math.fround(17.1)],
    [1e9, -1e9, 2 ** -120], [tiny, -tiny, normal], [2 ** 24, -(2 ** 24), 2 ** -24]];
  const directions = [[1, -2, 4], [Math.fround(.7), Math.fround(-.001), 1e9], [tiny, -normal, Math.fround(13.4)]];
  for (const origin of vectors) for (const direction of directions) for (const [lo, hi] of [[0, 1], [1, 1024], [1e6, 1e9], [0, normal]]) {
    const input = ray(origin, direction, lo, hi), times = Array.from({ length: 17 }, (_, i) => Math.fround(lo + (hi - lo) * i / 16));
    const result = exactSamples(input, times);
    for (const t of times) for (let axis = 0; axis < 3; axis++) {
      contains(result.positionBox, axis, Math.fround(origin[axis] + Math.fround(direction[axis] * t)));
      contains(result.positionBox, axis, Math.fround(origin[axis] + direction[axis] * t));
    }
  }
});

test('return values are deeply immutable, detached and explicitly scoped without terrain certificates', () => {
  const input = ray(new Float32Array([1, 2, 3]), new Float32Array([4, 5, 6]), 1, 2);
  const result = boundReliefPositionF32(input);
  input.origin[0] = 99; input.direction[0] = 99;
  assert.equal(result.origin[0], 1); assert.equal(result.direction[0], 4);
  for (const value of [result, result.origin, result.direction, result.positionBox, result.positionBox.minimum,
    result.components, result.components[0], result.components[0].productF32Range, result.assumptions]) assert.ok(Object.isFrozen(value));
  assert.throws(() => { result.positionBox.minimum[0] = -1; }, TypeError);
  for (const key of ['domainSupported', 'singleExpressionEnvelopeDerived', 'directedRoundingIncluded', 'subnormalFlushIncluded']) assert.equal(result[key], true);
  for (const key of ['canRejectRay', 'portableWgslCertificate', 'fieldCertificate', 'performanceAccepted']) assert.equal(result[key], false);
  assert.match(result.assumptions[0], /no other algebraic reassociation/);
});

test('invalid, non-F32, shared, sparse, nonfinite and out-of-domain inputs reject', () => {
  const valid = ray([0, 0, 0], [1, 0, 0], 0, 1);
  for (const value of [null, {}, { ...valid, origin: [0, 0] }, { ...valid, origin: Array(3) },
    { ...valid, origin: [.1, 0, 0] }, { ...valid, direction: [0, 0, 0] },
    { ...valid, origin: [Infinity, 0, 0] }, { ...valid, direction: [NaN, 0, 0] },
    { ...valid, origin: [Math.fround(1e9 + 128), 0, 0] }, { ...valid, direction: [0, -Math.fround(1e9 + 128), 0] },
    { ...valid, minimumT: -1 }, { ...valid, minimumT: 2 }, { ...valid, maximumT: 1e9 + 1 },
    { ...valid, maximumT: Infinity }, { ...valid, minimumT: NaN },
    { ...valid, origin: new Float32Array(new SharedArrayBuffer(12)) },
    { ...valid, direction: new Float64Array(new SharedArrayBuffer(24)) },
    { ...valid, origin: new DataView(new ArrayBuffer(12)) }]) assert.throws(() => boundReliefPositionF32(value));
});

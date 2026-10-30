import test from 'node:test';
import assert from 'node:assert/strict';
import { boundPointField, boundBilinearHeightRange, classifyPointFieldInterval } from '../engine/terrain/point-field-range.mjs';

const f = Math.fround;
const inside = (value, range) => assert.ok(value >= range[0] && value <= range[1], `${value} outside ${range}`);
const mixForms = [
  (a, b, w) => f(f(a * f(1 - w)) + f(b * w)),
  (a, b, w) => f(a + f(f(b - a) * w)),
  (a, b, w) => f(a + (b - a) * w),
  (a, b, w) => f(a + f(b - a) * w),
  (a, b, w) => f(a * f(1 - w) + f(b * w)),
  (a, b, w) => f(f(a * f(1 - w)) + b * w),
];

test('mixed v4 bounds include additive camera-parent contribution beyond both individual ranges', () => {
  const bounds = boundPointField({ radialAltitude: [150, 150], parent: [100, 100],
    actor: [200, 200], actorWeight: [1, 1],
    camera: { height: [300, 300], weight: [1, 1], actorMask: [1, 1] } });
  inside(400, bounds.height); inside(-250, bounds.field);
  assert.ok(bounds.height[0] > 399 && bounds.height[1] < 401);
});

test('full weight intervals preserve lerp correlation rather than doubling the raw range', () => {
  const range = boundBilinearHeightRange([-12000, 10000]);
  assert.ok(range[0] > -12000.1 && range[0] < -12000);
  assert.ok(range[1] < 10000.1 && range[1] > 10000);
});

test('independent f32 interpolation and composition variants stay enclosed over randomized domains', () => {
  let seed = 0x947a1;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (let i = 0; i < 2500; i++) {
    const p = f(-12000 + random() * 22000), a = f(-12000 + random() * 22000);
    const c = f(-12000 + random() * 22000), h = f(-12000 + random() * 32000);
    const w = f(random()), cw = f(random()), mask = f(random());
    const range = boundPointField({ radialAltitude: [h, h], parent: [p, p], actor: [a, a],
      actorWeight: [0, 1], camera: { height: [c, c], weight: [0, 1], actorMask: [0, 1] } });
    for (const lerp of mixForms) {
      const height = f(lerp(p, a, w) + f(f(f(c - p) * cw) * mask));
      inside(height, range.height); inside(f(h - height), range.field);
    }
    const corners = [p, a, c, f(-12000 + random() * 22000)];
    const bilinear = boundBilinearHeightRange([Math.min(...corners), Math.max(...corners)]);
    for (const lerp of mixForms) inside(lerp(lerp(p, a, w), lerp(c, corners[3], w), cw), bilinear);
  }
});

test('signed zeros, subnormals and flush-to-zero stay enclosed without mutating inputs', () => {
  for (const value of [-0, 0, 2 ** -149, -(2 ** -149), 2 ** -126, -(2 ** -126)]) {
    const nodes = Object.freeze([value, value]);
    const range = boundBilinearHeightRange(nodes);
    inside(value, range); inside(0, range);
    assert.ok(Object.isFrozen(range));
    const bound = boundPointField({ radialAltitude: nodes, parent: nodes, actor: nodes, actorWeight: [0, 1] });
    inside(0, bound.field); assert.ok(Object.isFrozen(bound));
    assert.ok(Object.isFrozen(bound.field)); assert.ok(Object.isFrozen(bound.height));
  }
});

test('poisoned ranges, missing camera components and arithmetic overflow fail closed', () => {
  const good = { radialAltitude: [0, 1], parent: [0, 1], actor: [0, 1], actorWeight: [0, 1] };
  for (const value of [null, [], [0], [0, 1, 2], [NaN, 1], [0, Infinity], [2, 1], [0.1, 1]]) {
    assert.throws(() => boundPointField({ ...good, parent: value }), RangeError);
  }
  for (const actorWeight of [[-1, 1], [0, 2]]) assert.throws(() => boundPointField({ ...good, actorWeight }), RangeError);
  assert.throws(() => boundPointField({ ...good, camera: {} }), RangeError);
  assert.throws(() => boundPointField({ ...good, camera: false }), RangeError);
  assert.throws(() => boundBilinearHeightRange([f(-3e38), f(3e38)]), RangeError);
});

test('zero-free grazing intervals still overlap the canonical acceptance band', () => {
  assert.equal(classifyPointFieldInterval([f(.04), f(.045)], [0, 100]).classification, 'uncertain');
  assert.equal(classifyPointFieldInterval([f(-.045), f(-.04)], [0, 100]).classification, 'uncertain');
  assert.equal(classifyPointFieldInterval([f(.06), f(.08)], [0, 100000]).classification, 'uncertain');
  const positive = classifyPointFieldInterval([1, 2], [0, 100000]);
  assert.equal(positive.classification, 'positive-outside-band');
  assert.equal(classifyPointFieldInterval([-2, -1], [0, 100000]).classification, 'negative-outside-band');
  assert.equal(classifyPointFieldInterval([-2, 2], [0, 1]).classification, 'uncertain');
  assert.equal(classifyPointFieldInterval([positive.toleranceUpperBound, 2], [0, 100000]).classification, 'uncertain');
  assert.ok(Object.isFrozen(positive));
  assert.throws(() => classifyPointFieldInterval([1, 2], [-1, 1]), RangeError);
  assert.throws(() => classifyPointFieldInterval([1, 2], [0, Infinity]), RangeError);
});

test('operand flushing is enclosed even when a subnormal weight times a large height becomes normal', () => {
  const inputs = { radialAltitude: [0, 0], parent: [0, 0], actor: [0, 0], actorWeight: [0, 0],
    camera: { height: [2 ** 100, 2 ** 100], weight: [2 ** -149, 2 ** -149], actorMask: [1, 1] } };
  const range = boundPointField(inputs);
  inside(2 ** -49, range.height); inside(0, range.height); inside(0, range.field);
});

test('narrow intervals include explicit operand/result flush models and exponent extremes', () => {
  const flush = value => Math.abs(f(value)) < 2 ** -126 ? Math.sign(value) * 0 : f(value);
  const options = [-0, 0, 2 ** -149, -(2 ** -149), 2 ** -127, -(2 ** -127), 2 ** -126, -(2 ** -126), -12000, 10000, 2 ** 100, -(2 ** 100)];
  const weights = [0, 2 ** -149, 2 ** -127, 2 ** -126, f(.01), .5, 1];
  for (let i = 0; i < 300; i++) {
    const p = options[i % options.length], a = options[(i * 7 + 1) % options.length];
    const c = options[(i * 3 + 2) % options.length];
    const w = weights[i % weights.length], cw = weights[(i * 2 + 1) % weights.length];
    const mask = weights[(i * 3 + 1) % weights.length];
    const range = boundPointField({ radialAltitude: [p, p], parent: [p, p], actor: [a, a], actorWeight: [w, w],
      camera: { height: [c, c], weight: [cw, cw], actorMask: [mask, mask] } });
    for (const round of [f, flush]) {
      const mul = (x, y) => round(round(x) * round(y));
      const add = (x, y) => round(round(x) + round(y));
      const sub = (x, y) => round(round(x) - round(y));
      const height = add(add(mul(p, sub(1, w)), mul(a, w)), mul(mul(sub(c, p), cw), mask));
      inside(height, range.height); inside(sub(p, height), range.field);
    }
  }
});

test('sparse or inherited endpoints cannot manufacture a spatial acceptance certificate', () => {
  for (const sparse of [new Array(2), [, 1], [0, ,]]) {
    assert.throws(() => boundBilinearHeightRange(sparse), RangeError);
    assert.throws(() => classifyPointFieldInterval([1, 2], sparse), RangeError);
    assert.throws(() => classifyPointFieldInterval(sparse, [0, 1]), RangeError);
  }
  const inherited = new Array(2);
  Object.setPrototypeOf(inherited, Object.assign(Object.create(Array.prototype), { 0: 0, 1: 1 }));
  assert.throws(() => classifyPointFieldInterval([1, 2], inherited), RangeError);
});

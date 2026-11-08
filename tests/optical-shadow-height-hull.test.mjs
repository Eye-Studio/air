import test from 'node:test';
import assert from 'node:assert/strict';
import { isOutsideLightReceiverHeightHull as outside } from '../engine/render/optical-shadow-height-hull.mjs';

const box = (min, max = min) => ({ min: min.slice(), max: max.slice() });
const plane = { normal: [0, 1, 0], constant: 0 };
const point = p => box(p);
const negate = p => ({ normal: p.normal.map(v => -v), constant: -p.constant });

test('both signs: strictly outside height hull rejects, inside and contact remain unresolved', () => {
  const light = box([-1, 2, -1], [1, 3, 1]);
  for (const p of [plane, negate(plane)]) {
    assert.equal(outside(box([-1, -3, -1], [1, -1, 1]), light, p), true);
    assert.equal(outside(box([-1, 4, -1], [1, 5, 1]), light, p), true);
    for (const y of [0, 1, 2, 3]) assert.equal(outside(point([0, y, 0]), light, p), false);
    assert.equal(outside(box([-1, -1, -1], [1, 0, 1]), light, p), false);
    assert.equal(outside(box([-1, 3, -1], [1, 4, 1]), light, p), false);
  }
});

test('actual thin Lab lamp crosses underside but cannot be shadowed there by low actor', () => {
  const underside = { normal: [0, 1, 0], constant: -12.2 };
  const light = box([-12.025, 12.165, -16.025], [12.025, 12.215, -15.975]);
  const actor = box([-.5, 0, -20.5], [.5, 1.8, -19.5]);
  assert.equal(outside(actor, light, underside), true);
  assert.equal(outside(actor, light, negate(underside)), true);
  assert.equal(outside(point([0, 12.2, -16]), light, underside), false);
  assert.equal(outside(point([0, 12.18, -16]), light, underside), false);
});

test('independent emitter-to-plane segments never reject for arbitrary normals and translated planes', () => {
  let state = 317;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  let separated = 0;
  for (let i = 0; i < 300; i++) {
    const raw = [random() * 2 - 1, random() * 2 - 1, random() * 2 - 1], norm = Math.hypot(...raw);
    const normal = raw.map(v => v / norm), anchor = [random() * 200 - 100, random() * 200 - 100, random() * 200 - 100];
    const constant = -normal.reduce((s, v, c) => s + v * anchor[c], 0), p = { normal, constant };
    const tangentRaw = Math.abs(normal[0]) < .8 ? [1, 0, 0] : [0, 1, 0];
    const d = tangentRaw.reduce((s, v, c) => s + v * normal[c], 0);
    const tangent = tangentRaw.map((v, c) => v - d * normal[c]);
    const receiver = anchor.map((v, c) => v + tangent[c] * 10);
    const emitter = anchor.map((v, c) => v + normal[c] * (i % 2 ? -5 : 5) + tangent[c]);
    const light = box(emitter.map(v => v - .1), emitter.map(v => v + .1));
    for (const t of [0, .01, .25, .5, .99, 1]) {
      const q = emitter.map((v, c) => (1 - t) * v + t * receiver[c]);
      assert.equal(outside(point(q), light, p), false, `segment ${i}/${t}`);
      assert.equal(outside(point(q), light, negate(p)), false);
    }
    const far = anchor.map((v, c) => v + normal[c] * 20);
    assert.equal(outside(point(far), light, p), true); separated++;
  }
  assert.equal(separated, 300);
});

test('large cancellation and roundoff-scale boundary offsets never authorize rejection', () => {
  const light = point([0, 1, 0]);
  for (const y of [-0, 0, 1, 1 + Number.EPSILON]) assert.equal(outside(point([0, y, 0]), light, plane), false);
  // A tiny negative exact height without cancellation is genuinely separated;
  // closeness alone is not numerical uncertainty relative to its own scale.
  assert.equal(outside(point([0, -Number.EPSILON, 0]), light, plane), true);
  const cancellation = { normal: [0, 1, 0], constant: -1 };
  assert.equal(outside(point([0, 1 - Number.EPSILON, 0]), point([0, 2, 0]), cancellation), false);
  const translated = { normal: [0, 1, 0], constant: -1e12 }, elevated = point([0, 1e12 + 1, 0]);
  for (const y of [1e12 - .001, 1e12, 1e12 + 1, 1e12 + 1.001])
    assert.equal(outside(point([0, y, 0]), elevated, translated), false);
  assert.equal(outside(point([0, 1e12 - 1, 0]), elevated, translated), true);
  assert.equal(outside(point([0, -Number.MIN_VALUE, 0]), point([0, Number.MIN_VALUE, 0]), plane), false);
});

test('nonfinite arithmetic/overflow and malformed geometry fail closed without mutation', () => {
  const caster = box([0, 4, 0]), light = box([0, 2, 0], [0, 3, 0]);
  const saved = structuredClone({ caster, light, plane }); assert.equal(outside(caster, light, plane), true);
  assert.deepEqual({ caster, light, plane }, saved);
  for (const bad of [null, {}, box([0, NaN, 0]), box([0, 2, 0], [0, 1, 0]), { min: [0, , 0], max: [1, 1, 1] }]) assert.equal(outside(bad, light, plane), false);
  for (const p of [null, { normal: [0, 0, 0], constant: 0 }, { normal: [0, 1, 0], constant: Infinity }]) assert.equal(outside(caster, light, p), false);
  const n = 1 / Math.sqrt(3), huge = point([Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE]);
  assert.equal(outside(huge, light, { normal: [n, n, n], constant: Number.MAX_VALUE }), false);
});

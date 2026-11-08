import test from 'node:test';
import assert from 'node:assert/strict';
import { isOutsideLightReceiverDomainHull as outside } from '../engine/render/optical-shadow-domain.mjs';

const box = (min, max = min) => ({ min: min.slice(), max: max.slice() });
const point = p => box(p);
const vertices = b => Array.from({ length: 8 }, (_, mask) => b.min.map((v, i) => mask & (1 << i) ? b.max[i] : v));
const axisOverlap = (a, b, c) => a.min.every((v, i) => a.max[i] >= Math.min(b.min[i], c.min[i]) && v <= Math.max(b.max[i], c.max[i]));

test('axis separation, contact, degenerate domains and swapped light/receiver preserve conservative semantics', () => {
  const light = box([-1, 2, -1], [1, 3, 1]), receiver = box([-2, 0, -2], [2, 0, 2]);
  assert.equal(outside(box([3, 0, 0], [4, 1, 1]), light, receiver), true);
  for (const p of [[0, 0, 0], [0, 2, 0], [1, 3, 1], [2, 0, 2]]) {
    assert.equal(outside(point(p), light, receiver), false);
    assert.equal(outside(point(p), receiver, light), false);
  }
  assert.equal(outside(point([0, 0, 0]), point([0, 0, 0]), point([0, 0, 0])), false);
  assert.equal(outside(point([0, 1, 0]), point([0, 0, 0]), point([0, 0, 0])), true);
});

test('a proved axis gap returns before generating overflowing corner directions', () => {
  // Individual supports stay finite, but their corner difference overflows.
  const light = point([-9e307, 0, 0]), receiver = point([9e307, 0, 0]);
  assert.equal(outside(point([0, 10, 0]), light, receiver), true);
  assert.equal(outside(point([0, 0, 0]), light, receiver), false);
});

test('finite lamp end face excludes low actor and wall wedge separates despite axis overlap', () => {
  const actor = box([-.4, 0, -20.4], [.4, 1.8, -19.6]);
  const lamp = box([-12.025, 12.165, -16.025], [12.025, 12.215, -15.975]);
  const endFace = box([12, 12.2, -16.18], [12, 12.44, -15.82]);
  assert.equal(outside(actor, lamp, endFace), true);
  // A narrow diagonal shadow wedge: axis projections overlap the caster, so
  // only a projected corner-pair direction can supply this exclusion.
  const light = box([0, 10, -.1], [.1, 10.1, .1]);
  const wall = box([10, 0, -1], [10, .1, 1]);
  const caster = box([1, 1, -.1], [2, 2, .1]);
  assert.equal(axisOverlap(caster, light, wall), true);
  assert.equal(outside(caster, light, wall), true);
  assert.equal(outside(caster, wall, light), true);
});

test('independent convex-combination segment points are never excluded, including all corners', () => {
  let seed = 829;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  let checks = 0;
  for (let scene = 0; scene < 80; scene++) {
    const origin = [random() * 2000 - 1000, random() * 2000 - 1000, random() * 2000 - 1000];
    const make = () => {
      const a = origin.map(v => v + random() * 20 - 10);
      return box(a, a.map(v => v + random() * 3));
    };
    const light = make(), receiver = make();
    for (const l of vertices(light)) for (const r of vertices(receiver)) for (const t of [0, .125, .5, .875, 1]) {
      const p = l.map((v, i) => (1 - t) * v + t * r[i]);
      const caster = box(p.map(v => v - .0001), p.map(v => v + .0001));
      assert.equal(outside(caster, light, receiver), false); checks++;
    }
  }
  assert.equal(checks, 25600);
});

test('projection direction construction works in XY, XZ and YZ and with translated geometry', () => {
  for (const [x, y] of [[0, 1], [0, 2], [1, 2]]) for (const shift of [0, 1000, 1e12]) {
    const embed = (a, b, c = 0) => { const p = [shift + c, shift + c, shift + c]; p[x] = shift + a; p[y] = shift + b; return p; };
    const l = box(embed(0, 10, -.1), embed(.1, 10.1, .1));
    const r = box(embed(10, 0, -1), embed(10, .1, 1));
    const c = box(embed(1, 1, -.1), embed(2, 2, .1));
    assert.equal(axisOverlap(c, l, r), true); assert.equal(outside(c, l, r), true);
  }
});

test('scale-aware roundoff and underflow slack keep near-contact cases unresolved', () => {
  const light = point([1, 1, 1]), receiver = point([2, 2, 2]);
  assert.equal(outside(point([1 - Number.EPSILON, 1, 1]), light, receiver), false);
  const shifted = point([1e12, 1e12, 1e12]);
  assert.equal(outside(point([1e12 - .001, 1e12, 1e12]), shifted, shifted), false);
  assert.equal(outside(point([-Number.MIN_VALUE, 0, 0]), point([0, 0, 0]), point([0, 0, 0])), false);
});

test('malformed/nonfinite/overflow inputs fail closed and ordinary inputs remain unmodified', () => {
  const caster = box([3, 0, 0]), light = box([0, 0, 0]), receiver = box([1, 1, 1]);
  const saved = structuredClone({ caster, light, receiver }); assert.equal(outside(caster, light, receiver), true);
  assert.deepEqual({ caster, light, receiver }, saved);
  for (const bad of [null, false, {}, box([0, NaN, 0]), box([0, 1, 0], [0, 0, 0]), { min: [0, , 0], max: [1, 1, 1] }]) {
    assert.equal(outside(bad, light, receiver), false); assert.equal(outside(caster, bad, receiver), false); assert.equal(outside(caster, light, bad), false);
  }
  assert.equal(outside(caster, point([-Number.MAX_VALUE, 0, 0]), point([Number.MAX_VALUE, 0, 0])), false);
});

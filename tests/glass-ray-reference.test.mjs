import test from 'node:test';
import assert from 'node:assert/strict';
import { intersectGlassBoundary } from '../engine/water/glass-ray-reference.mjs';

const ORDINARY = [0.04, 0.043, 0.12, 0.004];
const close = (a, b, e = 1e-12) => assert.ok(Math.abs(a - b) <= e, `${a} != ${b} ±${e}`);
const close3 = (a, b, e = 1e-12) => {
  assert.equal(a.length, 3);
  for (let i = 0; i < 3; i++) close(a[i], b[i], e);
};
const point = (ro, rd, t) => [ro[0] + rd[0] * t, ro[1] + rd[1] * t, ro[2] + rd[2] * t];
const radial = (p) => Math.hypot(p[0], p[2]);

test('ordinary outer-wall hit from outside', () => {
  const ro = [0.2, 0.06, 0], rd = [-1, 0, 0];
  const hit = intersectGlassBoundary(ro, rd, ORDINARY);
  assert.equal(hit.feature, 'outer-wall');
  close(hit.t, 0.2 - ORDINARY[1]);
  close3(hit.normal, [1, 0, 0]);
  close(radial(point(ro, rd, hit.t)), ORDINARY[1]);
});

test('ordinary inner-wall from cavity', () => {
  const ro = [0, 0.06, 0], rd = [1, 0, 0];
  const hit = intersectGlassBoundary(ro, rd, ORDINARY);
  assert.equal(hit.feature, 'inner-wall');
  close(hit.t, ORDINARY[0]);
  close3(hit.normal, [-1, 0, 0]);
});

test('ordinary outer-bottom and inner-bottom', () => {
  const outer = intersectGlassBoundary([0.01, -0.05, 0], [0, 1, 0], ORDINARY);
  assert.equal(outer.feature, 'outer-bottom');
  close(outer.t, 0.05);
  close3(outer.normal, [0, -1, 0]);

  const inner = intersectGlassBoundary([0.01, 0.08, 0], [0, -1, 0], ORDINARY);
  assert.equal(inner.feature, 'inner-bottom');
  close(inner.t, 0.08 - ORDINARY[3]);
  close3(inner.normal, [0, 1, 0]);
});

test('top rim annulus', () => {
  const rMid = 0.5 * (ORDINARY[0] + ORDINARY[1]);
  const ro = [rMid, 0.2, 0], rd = [0, -1, 0];
  const hit = intersectGlassBoundary(ro, rd, ORDINARY);
  assert.equal(hit.feature, 'rim');
  close(hit.t, 0.2 - ORDINARY[2]);
  close3(hit.normal, [0, 1, 0]);
});

test('thin 20 micrometer wall and bottom', () => {
  const dims = [0.04, 0.04 + 20e-6, 0.12, 20e-6];
  const wall = intersectGlassBoundary([0.2, 0.06, 0], [-1, 0, 0], dims);
  assert.equal(wall.feature, 'outer-wall');
  close(wall.t, 0.2 - dims[1], 1e-15);
  const fromAxis = intersectGlassBoundary([0, 0.06, 0], [1, 0, 0], dims);
  assert.equal(fromAxis.feature, 'inner-wall');
  close(fromAxis.t, dims[0], 1e-15);
  const glass = intersectGlassBoundary([dims[0] + 1e-7, 0.06, 0], [1, 0, 0], dims);
  assert.equal(glass.feature, 'outer-wall');
  close(glass.t, dims[1] - (dims[0] + 1e-7), 1e-12);

  const bottom = intersectGlassBoundary([0.01, -0.01, 0], [0, 1, 0], dims);
  assert.equal(bottom.feature, 'outer-bottom');
  const cavityFloor = intersectGlassBoundary([0.01, 0.05, 0], [0, -1, 0], dims);
  assert.equal(cavityFloor.feature, 'inner-bottom');
  close(cavityFloor.t, 0.05 - dims[3], 1e-15);
});

test('thin 50 micrometer wall and bottom', () => {
  const dims = [0.03, 0.03 + 50e-6, 0.1, 50e-6];
  const hit = intersectGlassBoundary([0, 0.05, 0], [1, 0, 0], dims);
  assert.equal(hit.feature, 'inner-wall');
  close(hit.t, dims[0], 1e-15);
  const exit = intersectGlassBoundary([dims[0] + 1e-8, 0.05, 0], [1, 0, 0], dims);
  assert.equal(exit.feature, 'outer-wall');
  close(radial(point([dims[0] + 1e-8, 0.05, 0], [1, 0, 0], exit.t)), dims[1], 1e-12);
});

test('inside starts: cavity and glass wall', () => {
  // Open mouth: r < rin, upward leaves without a glass boundary.
  assert.equal(intersectGlassBoundary([0.01, 0.05, 0], [0, 1, 0], ORDINARY), null);

  const cavitySide = intersectGlassBoundary([0.01, 0.05, 0], [1, 0, 0], ORDINARY);
  assert.equal(cavitySide.feature, 'inner-wall');

  const inGlass = intersectGlassBoundary([0.0415, 0.06, 0], [1, 0, 0], ORDINARY);
  assert.equal(inGlass.feature, 'outer-wall');
  close(inGlass.t, ORDINARY[1] - 0.0415);

  const inBottom = intersectGlassBoundary([0.01, 0.002, 0], [0, -1, 0], ORDINARY);
  assert.equal(inBottom.feature, 'outer-bottom');
  close(inBottom.t, 0.002);
});

test('far-side same cylinder via tMin after near root', () => {
  // Chord with rin < impact < rout hits outer twice and skips the cavity.
  const dims = [0.5, 1, 2, 0.25];
  const impact = 0.75;
  const half = Math.sqrt(dims[1] * dims[1] - impact * impact);
  const ro = [impact, 1, 2], rd = [0, 0, -1];
  const near = intersectGlassBoundary(ro, rd, dims);
  assert.equal(near.feature, 'outer-wall');
  close(near.t, 2 - half, 1e-12);
  const far = intersectGlassBoundary(ro, rd, dims, near.t);
  assert.equal(far.feature, 'outer-wall');
  close(far.t, 2 + half, 1e-12);
  close3(far.normal, [impact / dims[1], 0, -Math.sqrt(1 - (impact / dims[1]) ** 2)], 1e-12);
});

test('exact and near tangent outer cylinder', () => {
  const dims = [0.5, 1, 2, 0.25];
  const R = dims[1];
  const exact = intersectGlassBoundary([R, 1, 1], [0, 0, -1], dims);
  assert.equal(exact.feature, 'outer-wall');
  close(exact.t, 1);
  close(radial(point([R, 1, 1], [0, 0, -1], exact.t)), R, 1e-15);

  assert.equal(intersectGlassBoundary([R + 1e-14, 1, 1], [0, 0, -1], dims), null);
  assert.equal(intersectGlassBoundary([R + 1e-6, 1, 1], [0, 0, -1], dims), null);
});

test('axial rays hit bottoms/rim, not walls', () => {
  const up = intersectGlassBoundary([0.0415, -0.1, 0], [0, 1, 0], ORDINARY);
  assert.equal(up.feature, 'outer-bottom');
  const rim = intersectGlassBoundary([0.0415, 0.05, 0], [0, 1, 0], ORDINARY);
  assert.equal(rim.feature, 'rim');
  const cavityUp = intersectGlassBoundary([0, 0.05, 0], [0, 1, 0], ORDINARY);
  assert.equal(cavityUp, null);
  const down = intersectGlassBoundary([0, 0.05, 0], [0, -1, 0], ORDINARY);
  assert.equal(down.feature, 'inner-bottom');
});

test('non-unit direction scales t', () => {
  const unit = intersectGlassBoundary([0.2, 0.06, 0], [-1, 0, 0], ORDINARY);
  const fast = intersectGlassBoundary([0.2, 0.06, 0], [-2, 0, 0], ORDINARY);
  assert.equal(unit.feature, fast.feature);
  close(fast.t, unit.t / 2);
  close3(point([0.2, 0.06, 0], [-1, 0, 0], unit.t),
    point([0.2, 0.06, 0], [-2, 0, 0], fast.t));
});

test('invalid args rejected; misses return null', () => {
  assert.throws(() => intersectGlassBoundary([0, 0], [1, 0, 0], ORDINARY), TypeError);
  assert.throws(() => intersectGlassBoundary([0, 0, 0], [0, 0, 0], ORDINARY), RangeError);
  assert.throws(() => intersectGlassBoundary([0, 0, 0], [1, 0, 0], [0.04, 0.03, 0.1, 0.01]), RangeError);
  assert.throws(() => intersectGlassBoundary([0, 0, 0], [1, 0, 0], [0.04, 0.05, 0.01, 0.02]), RangeError);
  assert.throws(() => intersectGlassBoundary([0, 0, 0], [1, 0, 0], [NaN, 0.05, 0.1, 0.01]), TypeError);
  assert.throws(() => intersectGlassBoundary([0, 0, 0], [1, 0, 0], ORDINARY, NaN), RangeError);
  assert.throws(() => intersectGlassBoundary(new Array(3), [1, 0, 0], ORDINARY), TypeError);
  assert.throws(() => intersectGlassBoundary([0, 0, 0], new Array(3), ORDINARY), TypeError);
  assert.throws(() => intersectGlassBoundary([0, 0, 0], [1, 0, 0], new Array(4)), TypeError);
  assert.equal(intersectGlassBoundary([10, 10, 10], [0, 1, 0], ORDINARY), null);
});

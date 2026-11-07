import test from 'node:test';
import assert from 'node:assert/strict';
import { measureDofImpulse } from '../tools/dof-energy-metrics.mjs';

function fixture(width = 5, height = 5, center = [2, 2]) {
  return { width, height, center, rgba: new Float64Array(width * height * 4) };
}
const put = (f, x, y, value, channel = 0) => { f.rgba[(y * f.width + x) * 4 + channel] = value; };

test('single impulses and translations use integer pixel centers and selected RGB mass', () => {
  for (const [x, y] of [[2, 2], [3, 1], [0, 4]]) {
    const f = fixture(); put(f, x, y, 0.125);
    const r = measureDofImpulse(f);
    assert.equal(r.mass, 0.125); assert.equal(r.peak, 0.125);
    assert.deepEqual(r.centroid, [x, y]); assert.equal(r.nonzeroCount, 1);
    assert.equal(r.radialSecondMoment, (x - 2) ** 2 + (y - 2) ** 2);
    assert.equal(r.rmsRadius, Math.hypot(x - 2, y - 2));
  }
  const a = fixture(), b = fixture(7, 7, [3, 3]);
  put(a, 3, 1, 4); put(b, 4, 2, 4);
  assert.equal(measureDofImpulse(a).radialSecondMoment, measureDofImpulse(b).radialSecondMoment);
});

test('symmetric four-point and fractional mass have independently known moments', () => {
  const f = fixture();
  for (const [x, y] of [[0, 2], [4, 2], [2, 0], [2, 4]]) put(f, x, y, 0.25);
  const r = measureDofImpulse(f);
  assert.deepEqual(r, { mass: 1, peak: 0.25, centroid: [2, 2], secondMoments: { xx: 2, xy: 0, yy: 2 },
    radialSecondMoment: 4, rmsRadius: 2, nonzeroCount: 4 });
  const g = fixture(2, 1, [0, 0]); put(g, 0, 0, 0.125, 2); put(g, 1, 0, 0.375, 2);
  put(g, 0, 0, 100, 0); g.rgba[3] = 200;
  const selected = measureDofImpulse({ ...g, channel: 2 });
  assert.equal(selected.mass, 0.5); assert.deepEqual(selected.centroid, [0.75, 0]);
  assert.equal(selected.radialSecondMoment, 0.75); assert.equal(selected.nonzeroCount, 2);
});

test('zero signal has explicit null location and spread, with no threshold clipping', () => {
  const f = fixture(1, 1, [0, 0]);
  assert.deepEqual(measureDofImpulse(f), { mass: 0, peak: 0, centroid: null, secondMoments: null,
    radialSecondMoment: null, rmsRadius: null, nonzeroCount: 0 });
  put(f, 0, 0, Number.MIN_VALUE);
  const r = measureDofImpulse(f);
  assert.equal(r.mass, Number.MIN_VALUE); assert.equal(r.nonzeroCount, 1); assert.equal(r.rmsRadius, 0);
});

test('results are frozen and caller arrays remain unchanged', () => {
  const f = fixture(); put(f, 1, 1, 2);
  const before = f.rgba.slice(), center = [...f.center];
  const r = measureDofImpulse(f);
  assert.ok(Object.isFrozen(r)); assert.ok(Object.isFrozen(r.centroid)); assert.ok(Object.isFrozen(r.secondMoments));
  assert.deepEqual(f.rgba, before); assert.deepEqual(f.center, center);
});

test('dimensions, exact extents, dense centers and all active channels are validated', () => {
  const f = fixture();
  for (const more of [{ width: 0 }, { height: -1 }, { width: 1.5 }, { width: Infinity },
    { width: 16777217 }, { channel: 3 }, { channel: -1 }, { channel: 0.5 },
    { center: [1.5, 2] }, { center: [-1, 2] }, { center: [5, 2] }, { center: [2, NaN] },
    { center: Array(2) }, { rgba: new Float64Array(99) }, { rgba: Array(100) }, { rgba: Buffer.alloc(100) }])
    assert.throws(() => measureDofImpulse({ ...f, ...more }));
  for (const value of [-1, NaN, Infinity, -Infinity]) for (const channel of [0, 1, 2, 3]) {
    const bad = fixture(); bad.rgba[channel] = value;
    assert.throws(() => measureDofImpulse(bad), /finite and nonnegative/);
  }
  const shared = new Float32Array(new SharedArrayBuffer(400));
  assert.throws(() => measureDofImpulse({ ...f, rgba: shared }), /nonshared/);
  const huge = fixture(); put(huge, 0, 0, Number.MAX_VALUE); put(huge, 1, 0, Number.MAX_VALUE);
  assert.throws(() => measureDofImpulse(huge), /overflows/);
});

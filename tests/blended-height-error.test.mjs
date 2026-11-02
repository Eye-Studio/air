import test from 'node:test';
import assert from 'node:assert/strict';
import { createBilinearHeightPatch as bilinear, composeSmoothstepHeightPatch as compose,
  boundHeightPatchInterpolation as bound } from '../engine/terrain/blended-height-error.mjs';
import { evaluateBernsteinPatch as evaluate } from '../engine/terrain/bernstein-patch.mjs';

const mix = (a, b, t) => a + (b - a) * t;
const direct = (corners, x, y) => mix(mix(corners[0], corners[1], x), mix(corners[2], corners[3], x), y);
const smooth = t => t * t * (3 - 2 * t);

test('sloped bilinear field has interpolation error near zero, not its height range', () => {
  const b = bound(bilinear([1000, 2000, 3000, 4000]));
  assert.ok(b.heightErrorMeters < 1e-7);
  assert.ok(b.maximumHeight - b.minimumHeight >= 3000);
  assert.equal(b.gpuAdmitted, false); assert.equal(b.arithmeticCertified, false);
});
test('smoothstep composition matches independent scalar blend and bounds every sampled residual', () => {
  const p = [100, 130, 120, 90], d = [700, 720, 800, 750];
  for (const [a, b, c, e] of [[0, 1, 0, 1], [.2, .25, .8, .7], [1, 0, 1, 0]]) {
    const patch = compose({ parent: bilinear(p), detail: bilinear(d), weightX: { start: a, end: b }, weightY: { start: c, end: e } });
    const enclosure = bound(patch);
    for (let iy = 0; iy <= 32; iy++) for (let ix = 0; ix <= 32; ix++) {
      const x = ix / 32, y = iy / 32;
      const expected = mix(direct(p, x, y), direct(d, x, y), smooth(mix(a, b, x)) * smooth(mix(c, e, y)));
      assert.ok(Math.abs(evaluate(patch, x, y) - expected) < 1e-9);
      assert.ok(Math.abs(expected - direct(enclosure.coarseCorners, x, y)) <= enclosure.heightErrorMeters);
    }
  }
});
test('nested global/fine/point rectangular blends retain the actual polynomial, not vertex-only fitting', () => {
  const a = bilinear([0, 10, 20, 30]), b = bilinear([100, 0, 150, -40]), c = bilinear([80, 90, 500, 20]);
  const fine = compose({ parent: a, detail: b, weightX: { start: .1, end: .8 }, weightY: 1 });
  const point = compose({ parent: fine, detail: c, weightX: 1, weightY: { start: .3, end: .9 } });
  const enclosure = bound(point);
  for (let i = 0; i < 257; i++) {
    const x = (i * 97 % 257) / 256, y = i / 256;
    const f = mix(evaluate(a, x, y), evaluate(b, x, y), smooth(mix(.1, .8, x)));
    const expected = mix(f, evaluate(c, x, y), smooth(mix(.3, .9, y)));
    assert.ok(Math.abs(evaluate(point, x, y) - expected) < 1e-9);
    assert.ok(Math.abs(expected - direct(enclosure.coarseCorners, x, y)) <= enclosure.heightErrorMeters);
  }
  assert.ok(enclosure.heightErrorMeters > 1);
});
test('zero/one weights preserve parent/detail and invalid weights reject', () => {
  const parent = bilinear([10, 20, 30, 40]), detail = bilinear([100, 200, 300, 400]);
  for (const [weight, expected] of [[0, parent], [1, detail]])
    assert.equal(evaluate(compose({ parent, detail, weightX: weight }), .3, .7), evaluate(expected, .3, .7));
  for (const weightX of [-1, 2, NaN, { start: -.1, end: .5 }, { start: 0, end: Infinity }])
    assert.throws(() => compose({ parent, detail, weightX }));
  let calls = 0;
  assert.throws(() => compose({ parent, detail, weightX: { get start() { calls++; return 0; }, end: 1 } }), /data property/);
  assert.equal(calls, 0);
});
test('range expansion overflow cannot produce a finite-error but infinite-height result', () => {
  assert.throws(() => bound(bilinear(Array(4).fill(Number.MAX_VALUE))), /overflow/);
  assert.throws(() => bound(bilinear(Array(4).fill(-Number.MAX_VALUE))), /overflow/);
});

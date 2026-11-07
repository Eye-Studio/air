import test from 'node:test';
import assert from 'node:assert/strict';
import { scene, cameraRay } from '../tools/dof-occlusion-reference.mjs';
import { discCdf, hiddenPlanePixel, buildHiddenPlanePair } from '../tools/dof-hidden-plane-reference.mjs';

test('disc CDF covers and symmetrically bisects the finite aperture', () => {
  assert.equal(discCdf(-2), 0); assert.equal(discCdf(2), 1); assert.equal(discCdf(0), .5);
  assert.equal(discCdf(-Infinity), 0); assert.equal(discCdf(Infinity), 1);
  assert.throws(() => discCdf(NaN), RangeError);
  for (let i = 0; i <= 100; i++) {
    const x = i / 100; assert.ok(Math.abs(discCdf(x) + discCdf(-x) - 1) < 1e-14);
    if (i) assert.ok(discCdf(x) >= discCdf(x - .01));
  }
});

test('analytic hidden visibility matches independent lens-ray plane intersections', () => {
  const samples = 65536;
  for (const [x, y] of [[96, 64], [100, 64], [110, 16], [90, 64], [150, 64]]) {
    const expected = hiddenPlanePixel(x, y);
    let hidden = 0, green = 0;
    for (let i = 0; i < samples; i++) {
      const r = Math.sqrt((i + .5) / samples), a = i * Math.PI * (3 - Math.sqrt(5));
      const ray = cameraRay(x, y, [r * Math.cos(a), r * Math.sin(a)]);
      const at = z => ray.origin[0] + z * ray.direction[0] / ray.direction[2];
      if (at(1.5) >= 0) continue;
      if (at(3) >= 0) hidden++; else green++;
    }
    assert.ok(Math.abs(hidden / samples - expected.hidden) < .001);
    assert.ok(Math.abs(green / samples - expected.redWorld[1]) < .001);
  }
});

test('same pinhole input cannot determine two physically different aperture images', () => {
  const pair = buildHiddenPlanePair();
  assert.ok(pair.exposedPixels > 100);
  assert.ok(pair.unavoidableMaximumChannelError > .15);
  assert.ok(pair.redWorld.some((v, i) => Math.abs(v - pair.blueWorld[i]) > .3));
  for (let p = 0; p < scene.width * scene.height; p++) {
    const i = p * 4;
    const ray = cameraRay(p % scene.width, Math.floor(p / scene.width), [0, 0]);
    const traceWorld = hiddenColor => {
      const t1 = (1.5 - ray.origin[2]) / ray.direction[2];
      if (ray.origin[0] + t1 * ray.direction[0] >= 0) return { color: [0, 0, 0, 1], depth: t1 };
      const t2 = (3 - ray.origin[2]) / ray.direction[2];
      return { color: ray.origin[0] + t2 * ray.direction[0] >= 0 ? [...hiddenColor, 1] : [0, 1, 0, 1], depth: t2 };
    };
    const a = traceWorld([1, 0, 0]), b = traceWorld([0, 0, 1]);
    assert.deepEqual(a, b, 'Independently traced pinhole worlds must match');
    assert.deepEqual(Array.from(pair.color.subarray(i, i + 4)), a.color);
    assert.equal(pair.depth[i + 3], Math.fround(a.depth));
    assert.equal(pair.color[i], 0); assert.equal(pair.color[i + 2], 0);
    assert.ok(pair.depth[i + 3] > 0);
    // One identical estimate must be at least half as far from one endpoint.
    const estimate = .123;
    assert.ok(Math.max(Math.abs(estimate - pair.redWorld[i]), Math.abs(estimate - pair.blueWorld[i]))
      >= Math.abs(pair.redWorld[i] - pair.blueWorld[i]) / 2);
  }
});

test('spherical focus validity uses actual pixel focus Z, not just scalar distance', () => {
  assert.throws(() => hiddenPlanePixel(0, 0, { ...scene, focusDistance: 3.01 }), RangeError);
  assert.throws(() => hiddenPlanePixel(96, 64, { ...scene, apertureDiameter: 0 }), RangeError);
});

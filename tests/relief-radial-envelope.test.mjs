import test from 'node:test';
import assert from 'node:assert/strict';
import { boundReliefRadialF32 } from '../tools/relief-radial-envelope.mjs';

const frame = { radius: 16000, cameraHeight: 0, cameraPosition: [0, 0, 0], bodyCenter: [0, 0, -16000] };
const ray = (origin, direction, minimumT, maximumT = minimumT) => ({ origin, direction, minimumT, maximumT });
const contains = (a, v) => assert.ok(a && v >= a[0] && v <= a[1], `${v} outside ${a}`);
const r = Math.fround;
function reference(f, p) {
  const dot = (a, b) => r(r(r(a[0] * b[0]) + r(a[1] * b[1])) + r(a[2] * b[2]));
  const c = f.cameraPosition.map((v, i) => r(v - f.bodyCenter[i]));
  const length = r(Math.sqrt(dot(c, c))), up = c.map(v => r(v / length));
  const d = p.map((v, i) => r(v - f.cameraPosition[i])), vertical = dot(d, up);
  const tangent = d.map((v, i) => r(v - r(up[i] * vertical))), h = r(f.cameraHeight + vertical), tt = dot(tangent, tangent);
  const n = r(r(h * r(r(2 * f.radius) + h)) + tt), rh = r(f.radius + h);
  return r(n / r(r(Math.sqrt(r(r(rh * rh) + tt))) + f.radius));
}

test('outward radial rays enclose exact height and nearest operation regressions without box-width error', () => {
  const input = ray([0, 0, 0], [0, 0, 1], 0, 1000), result = boundReliefRadialF32(frame, input);
  assert.equal(result.operationTreeSupported, true, result.reason);
  assert.equal(result.rayParameterCorrelationRetained, true);
  for (const t of [0, 1, 100, 500, 1000]) { contains(result.radial, t); contains(result.radial, reference(frame, [0, 0, t])); }
  assert.ok(result.positionErrors.every(e => e < .01), 'rounding budget, not1000msegment extent');
  assert.equal(result.canRejectRay, false); assert.equal(result.fieldCertificate, false); assert.equal(result.portableWgslCertificate, false);
});

test('tangent and nonunit rays preserve correlated quadratic extrema including an interior minimum', () => {
  for (const input of [ray([0, 0, 0], [2, 0, 0], 0, 500), ray([-500, 0, 0], [2, 0, 0], 0, 500)]) {
    const result = boundReliefRadialF32(frame, input); assert.equal(result.operationTreeSupported, true, result.reason);
    for (let t = 0; t <= 500; t += 25) {
      const p = input.origin.map((v, i) => r(v + input.direction[i] * t));
      contains(result.radial, reference(frame, p));
      const x = input.origin[0] + input.direction[0] * t;
      contains(result.radial, x * x / (Math.sqrt(frame.radius ** 2 + x * x) + frame.radius));
    }
  }
});

test('large oblique world frame, scalar rays and shared endpoint bounds enclose nearest references', () => {
  const f = { radius: 6371000, cameraHeight: 370, cameraPosition: [0, 0, 0], bodyCenter: [0, -2489465, -5864888.5] };
  for (const t of [0, 100, 1000, 10000]) {
    const input = ray([1, 2, 3], [.5, .25, 1], t), result = boundReliefRadialF32(f, input);
    assert.equal(result.operationTreeSupported, true, result.reason);
    contains(result.radial, reference(f, input.origin.map((v, i) => r(v + input.direction[i] * t))));
    assert.ok(Object.isFrozen(result.up[0])); assert.ok(Object.isFrozen(result.radial));
  }
});

test('central singular domains remain unresolved and invalid inputs reject instead of certifying', () => {
  const center = boundReliefRadialF32(frame, ray([0, 0, -16000], [1, 0, 0], 0));
  assert.equal(center.operationTreeSupported, false); assert.equal(center.radial, null); assert.ok(center.reason);
  assert.equal(center.rayParameterCorrelationRetained, false);
  const overflow = boundReliefRadialF32(frame, ray([0, 0, 0], [0, 0, 1e9], 1e9));
  assert.equal(overflow.operationTreeSupported, false); assert.equal(overflow.radial, null);
  assert.throws(() => boundReliefRadialF32({ ...frame, radius: -1 }, ray([0, 0, 0], [1, 0, 0], 1)));
  assert.throws(() => boundReliefRadialF32(frame, ray([0, 0, 0], [0, 0, 0], 1)));
});

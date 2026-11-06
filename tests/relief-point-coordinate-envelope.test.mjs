import test from 'node:test';
import assert from 'node:assert/strict';
import { boundReliefPointCoordinateF32 } from '../tools/relief-point-coordinate-envelope.mjs';

function frame() {
  const f = new Float32Array(32);
  f[3] = 6371000; f[4] = 1; f[9] = 1; f[14] = 1;
  f[16] = f[17] = 128; f[18] = 100000; f[19] = -100000; f[21] = 1;
  return f;
}
const box = (a, b = a) => ({ minimum: [...a], maximum: [...b] });
const includes = (interval, x) => assert.ok(x >= interval[0] && x <= interval[1], `${x} not in ${interval}`);
function nearestReference(f, p) {
  const r = Math.fround;
  const q = p.map((v, i) => r(v - f[i]));
  const dot = offset => r(r(r(q[0] * f[offset]) + r(q[1] * f[offset + 1])) + r(q[2] * f[offset + 2]));
  const x = dot(4), y = dot(8), z = r(f[3] + dot(12)), s = f[20], c = f[21];
  const h = r(r(c * z) - r(s * y));
  const correction = r(r(x * x) / r(r(Math.sqrt(r(r(h * h) + r(x * x)))) + h));
  return [r(f[16] + r(r(Math.atan2(x, h)) * f[18])),
    r(f[17] + r(r(Math.atan2(r(y - r(s * correction)), r(z + r(c * correction)))) * f[19]))];
}

test('point and wide boxes enclose nearest-evaluation regression samples in all quadrants with positive h', () => {
  const f = frame();
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const a = [sx * 100, sy * 200, 5], b = [a[0] + 2, a[1] + 3, 8];
    const result = boundReliefPointCoordinateF32(f, box(a, b));
    assert.equal(result.operationTreeSupported, true);
    for (const p of [a, b, a.map((v, i) => (v + b[i]) / 2)]) {
      const value = nearestReference(f, p);
      includes(result.coordinate.x, value[0]); includes(result.coordinate.y, value[1]);
    }
    assert.equal(result.canRejectRay, false); assert.equal(result.portableWgslCertificate, false);
    assert.equal(result.fieldCertificate, false); assert.equal(result.mappingCertificate, false);
  }
});

test('uncertain axes, behind-horizon positions and overflow fail closed', () => {
  const f = frame();
  for (const p of [[0, 2, 0], [2, 0, 0], [2, 2, -6371000], [2, 2, -7000000], [1e30, 2, 0]]) {
    const rounded = p.map(Math.fround), result = boundReliefPointCoordinateF32(f, box(rounded));
    assert.equal(result.operationTreeSupported, false); assert.equal(result.coordinate, null);
    assert.equal(result.canRejectRay, false); assert.ok(result.reason);
  }
  const axisCrossing = boundReliefPointCoordinateF32(f, box([-2, 2, 0], [2, 3, 1]));
  assert.equal(axisCrossing.operationTreeSupported, false);
});

test('input validation and immutable output preserve ownership', () => {
  const f = frame(), input = box([100, 200, 0]);
  const result = boundReliefPointCoordinateF32(f, input);
  f[16] = 1000; input.minimum[0] = 999;
  assert.ok(result.coordinate.x[0] < 200);
  assert.ok(Object.isFrozen(result.intermediates.q[0]));
  assert.ok(Object.isFrozen(result.coordinate.x));
  assert.throws(() => boundReliefPointCoordinateF32([], input), /frame/);
  assert.throws(() => boundReliefPointCoordinateF32(frame(), box([NaN, 2, 3])), /box/);
  assert.throws(() => boundReliefPointCoordinateF32(frame(), box([2, 2, 3], [1, 3, 4])), /box/);
});

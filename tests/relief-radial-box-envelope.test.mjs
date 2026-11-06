import test from 'node:test';
import assert from 'node:assert/strict';
import { boundReliefRadialBoxF32 } from '../tools/relief-radial-box-envelope.mjs';

const f = Math.fround;
const frame = { radius: 6371000, cameraHeight: 370, cameraPosition: [0, 0, 0], bodyCenter: [0, -2489465, -5864888.5] };
const box = (minimum, maximum = minimum) => ({ minimum: [...minimum], maximum: [...maximum] });
const add = (a, b) => f(a + b), sub = (a, b) => f(a - b), mul = (a, b) => f(a * b);
const dot = (a, b) => add(add(mul(a[0], b[0]), mul(a[1], b[1])), mul(a[2], b[2]));
// Nearest-F32 scalar regression only: this is not the directed/FTZ soundness proof.
function replay(frame, position) {
  const offset = frame.cameraPosition.map((v, i) => sub(v, frame.bodyCenter[i]));
  const length = f(Math.sqrt(dot(offset, offset)));
  const up = offset.map(v => f(v / length));
  const d = position.map((v, i) => sub(v, frame.cameraPosition[i]));
  const vertical = dot(d, up), tangent = d.map((v, i) => sub(v, mul(up[i], vertical)));
  const h = add(frame.cameraHeight, vertical), tt = dot(tangent, tangent), R = frame.radius;
  return f(add(mul(h, add(mul(2, R), h)), tt) / add(f(Math.sqrt(add(mul(add(R, h), add(R, h)), tt))), R));
}
function contains(result, value) {
  assert.equal(result.operationTreeSupported, true, result.reason);
  assert.ok(Number.isFinite(value) && result.radial[0] <= value && value <= result.radial[1], String(value));
}
function flags(result) {
  for (const key of ['canRejectRay', 'fieldCertificate', 'portableWgslCertificate', 'performanceAccepted',
    'arbitraryReassociationSupported', 'rayParameterCorrelationRetained']) assert.equal(result[key], false);
}

test('axis frame and zero displacement hand cases', () => {
  const axis = { ...frame, bodyCenter: [0, 0, -6371370] };
  for (const [position, expected] of [[[0, 0, 0], 370], [[0, 0, 100], 470], [[0, 0, -100], 270]]) {
    const result = boundReliefRadialBoxF32(axis, box(position));
    contains(result, expected); contains(result, replay(axis, position)); flags(result);
  }
});

test('arbitrary AABB contains all corners and deterministic interior scalar replays', () => {
  for (const bounds of [box([-200, -300, -400], [400, 500, 900]), box([-50000, 100, 300], [30000, 2000, 8000]),
    box([1, 2, 3]), box([-1e7, 1e6, 1e6], [-9e6, 2e6, 2e6])]) {
    const result = boundReliefRadialBoxF32(frame, bounds);
    for (const x of [0, .125, .5, .875, 1]) for (const y of [0, .3, 1]) for (const z of [0, .7, 1]) {
      const point = [x, y, z].map((t, i) => f(bounds.minimum[i] + t * (bounds.maximum[i] - bounds.minimum[i])));
      contains(result, replay(frame, point));
    }
    flags(result);
  }
});

test('copied frozen results and caller data are independent', () => {
  const input = box([-1, -2, -3], [4, 5, 6]), before = structuredClone(input), beforeFrame = structuredClone(frame);
  const result = boundReliefRadialBoxF32(frame, input);
  assert.deepEqual(input, before); assert.deepEqual(frame, beforeFrame);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.radial) && Object.isFrozen(result.intermediates.up[0]));
  input.minimum[0] = -999;
  assert.equal(result.positionBox.minimum[0], -1);
  assert.throws(() => { result.positionBox.maximum[0] = 0; }, TypeError);
});

test('malformed, non-F32, nonfinite, unordered and oversized inputs throw', () => {
  for (const input of [null, {}, box([0, 0]), box([NaN, 0, 0]), box([0, 0, 0], [-1, 0, 0]),
    box([.1, 0, 0]), box([f(2e9), 0, 0]), { minimum: new Float32Array(3), maximum: [0, 0, 0] }]) {
    assert.throws(() => boundReliefRadialBoxF32(frame, input), TypeError);
  }
  for (const invalid of [null, { ...frame, radius: 0 }, { ...frame, cameraHeight: Infinity },
    { ...frame, cameraPosition: [.1, 0, 0] }, { ...frame, bodyCenter: [0, 0] }]) {
    assert.throws(() => boundReliefRadialBoxF32(invalid, box([0, 0, 0])), TypeError);
  }
});

test('central sqrt uncertainty and zero-length frame fail closed', () => {
  const axis = { ...frame, cameraHeight: 0, bodyCenter: [0, 0, -6371000] };
  for (const [frozenFrame, bounds] of [[axis, box([0, 0, -6371000])],
    [axis, box([-1, -1, -6371001], [1, 1, -6370999])],
    [{ ...frame, bodyCenter: [0, 0, 0] }, box([0, 0, 0])]]) {
    const result = boundReliefRadialBoxF32(frozenFrame, bounds);
    assert.equal(result.radial, null); assert.equal(result.operationTreeSupported, false);
    assert.match(result.reason, /unsupported/); flags(result);
  }
});

test('non-unit oblique up and signed-zero/subnormal positions remain bounded', () => {
  const oblique = { ...frame, cameraPosition: [10, 20, 30], bodyCenter: [-300, -400, -500] };
  for (const point of [[10, 20, 30], [123, -456, 789], [-0, 2 ** -149, -(2 ** -149)]]) {
    const result = boundReliefRadialBoxF32(oblique, box(point));
    contains(result, replay(oblique, point)); flags(result);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { boundPointSegmentCoordinates as bound } from '../tools/candidates/point-segment-domain.mjs';

// Independent f64 point evaluation, not a WGSL rounding/skip certificate.
// hypot(H,x)-H is algebraically equivalent to the producer's rationalized
// correction; test domains avoid cancellation-sensitive tiny nonzero x.
function coordinate(p, input) {
  const q = p.map((v, i) => v - input.anchor[i]);
  const dot = axis => q[0] * axis[0] + q[1] * axis[1] + q[2] * axis[2];
  const x = dot(input.east), y = dot(input.north);
  const z = input.anchorRadius + dot(input.up);
  const h = input.cosLatitude * z - input.sinLatitude * y;
  const correction = Math.hypot(h, x) - h;
  return [input.gridOrigin[0] + Math.atan2(x, h) * input.gridScale[0],
    input.gridOrigin[1] + Math.atan2(y - input.sinLatitude * correction,
      z + input.cosLatitude * correction) * input.gridScale[1]];
}
const base = { anchor: [0, 0, 0], east: [1, 0, 0], north: [0, 1, 0], up: [0, 0, 1],
  anchorRadius: 1000, sinLatitude: 0, cosLatitude: 1,
  gridOrigin: [256, 256], gridScale: [1000, -1000], positionErrorMetres: 0.1 };
function witnesses(error) {
  const result = [[0, 0, 0]];
  for (let axis = 0; axis < 3; axis++) for (const sign of [-1, 1]) {
    const p = [0, 0, 0]; p[axis] = sign * error; result.push(p);
  }
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) {
    result.push([x, y, z].map(v => v * error / Math.sqrt(3)));
  }
  return result;
}
function assertDense(input, steps = 128) {
  const result = bound(input);
  assert.ok(result, 'positive-H segment must produce a diagnostic enclosure');
  for (const axis of ['x', 'y']) {
    assert.ok(Array.isArray(result[axis]) && result[axis].length === 2);
    assert.ok(result[axis].every(Number.isFinite));
    assert.ok(result[axis][0] <= result[axis][1]);
  }
  for (let step = 0; step <= steps; step++) for (const offset of witnesses(input.positionErrorMetres)) {
    const p = input.start.map((v, i) => v + (input.end[i] - v) * step / steps + offset[i]);
    const expected = coordinate(p, input);
    for (let axis = 0; axis < 2; axis++) {
      const interval = result[axis === 0 ? 'x' : 'y'];
      assert.ok(expected[axis] >= interval[0] && expected[axis] <= interval[1],
        `${axis}:${step}:${offset}: ${expected[axis]} outside ${interval}`);
    }
  }
  return result;
}

test('dense straight segments enclose the exact stored projection including anchor radius', () => {
  for (const [start, end] of [
    [[-200, 50, -100], [300, -120, 100]],
    [[20, -250, 50], [300, 400, -50]],
    [[-300, -100, 100], [-20, 350, 200]],
    [[0, 0, 0], [0, 0, 0]],
  ]) assertDense({ ...base, start, end });
  const atAnchor = { ...base, start: [0, 0, 0], end: [0, 0, 0], positionErrorMetres: 0 };
  const result = bound(atAnchor);
  assert.ok(result);
  assert.ok(result.x[0] <= 256 && result.x[1] >= 256);
  assert.ok(result.y[0] <= 256 && result.y[1] >= 256);
});

test('latitude interior extremum cannot be bounded only by endpoint coordinates', () => {
  const input = { ...base, gridOrigin: [0, 0], gridScale: [1, 1],
    start: [-200, 1000, 0], end: [200, 1000, 0], positionErrorMetres: 0.01 };
  const middle = [0, 1000, 0];
  const centerY = coordinate(middle, input)[1];
  assert.ok(centerY > coordinate(input.start, input)[1]);
  assert.ok(centerY > coordinate(input.end, input)[1]);
  assert.ok(assertDense(input).y[1] >= centerY);
});

test('stored f32 nonorthogonal axes and nonzero latitude retain dense uncertainty witnesses', () => {
  const f32 = values => values.map(Math.fround);
  const anchor = [6371000, -2340000, 1800000];
  const frame = { ...base, anchor, anchorRadius: Math.fround(6371450),
    east: f32([0.99999994, 0.00017, -0.00013]),
    north: f32([-0.00016998, 0.99999994, 0.00011]),
    up: f32([0.00013002, -0.00010998, 1]),
    sinLatitude: Math.fround(0.39), cosLatitude: Math.fround(Math.sqrt(1 - 0.39 ** 2)),
    gridOrigin: [256, 256], gridScale: [1500000, -1300000], positionErrorMetres: 0.25 };
  assert.notEqual(frame.east.reduce((sum, v, i) => sum + v * frame.north[i], 0), 0);
  for (const [a, b] of [[[-500, 200, -80], [900, -300, 200]],
    [[-1000, 500, 100], [-300, -400, -200]]]) {
    assertDense({ ...frame, start: anchor.map((v, i) => v + a[i]), end: anchor.map((v, i) => v + b[i]) });
  }
});

test('positive/negative grid scales and origins preserve interval ordering and contain samples', () => {
  for (const sx of [-1000, 1000]) for (const sy of [-2000, 2000]) {
    const result = assertDense({ ...base, gridOrigin: [-17, 403], gridScale: [sx, sy],
      start: [-100, -150, 0], end: [200, 300, 50] });
    assert.ok(result.x[0] < result.x[1]); assert.ok(result.y[0] < result.y[1]);
  }
});

test('H crossing/touching zero, including positional uncertainty, returns unknown', () => {
  for (const [start, end, positionErrorMetres] of [
    [[0, 0, -1010], [0, 0, -990], 0],
    [[0, 0, -1000], [0, 0, -990], 0],
    [[0, 0, -999], [0, 0, -990], 2],
    [[0, 0, -1000], [0, 0, -1000], 0],
  ]) assert.equal(bound({ ...base, start, end, positionErrorMetres }), null);
  assertDense({ ...base, start: [0, 0, -990], end: [0, 0, -980], positionErrorMetres: 1 });
  assert.equal(bound({ ...base, sinLatitude: 0.6, cosLatitude: 0.8,
    start: [0, 0, -999.9], end: [0, 0, -999], positionErrorMetres: 1 }), null);
});

test('malformed frame, scale, radius and uncertainty inputs throw TypeError', () => {
  const valid = { ...base, start: [10, 20, 30], end: [40, 50, 60] };
  for (const patch of [
    { start: [NaN, 0, 0] }, { end: [0, Infinity, 0] }, { anchor: [1e12 + 1, 0, 0] },
    { start: [0, 0] }, { end: null }, { anchor: [0, 0, undefined] },
    { east: [3, 0, 0] }, { north: [0, 3, 0] }, { up: [0, 0, 3] },
    { east: [NaN, 0, 0] }, { north: [0, 1] }, { up: null },
    { anchorRadius: undefined }, { anchorRadius: 0 }, { anchorRadius: -1 },
    { anchorRadius: Infinity }, { anchorRadius: 1e12 + 1 },
    { sinLatitude: NaN }, { sinLatitude: 1.01 }, { cosLatitude: -1.01 },
    { gridOrigin: [0] }, { gridOrigin: [0, Infinity] }, { gridOrigin: ['0', 0] },
    { gridScale: [0, 1] }, { gridScale: [1, 0] }, { gridScale: [1e9 + 1, 1] },
    { gridScale: [1, -1e9 - 1] }, { gridScale: [1, NaN] }, { gridScale: null },
    { positionErrorMetres: -1 }, { positionErrorMetres: Infinity },
    { positionErrorMetres: 1000001 }, { positionErrorMetres: undefined },
  ]) assert.throws(() => bound({ ...valid, ...patch }), TypeError);
});

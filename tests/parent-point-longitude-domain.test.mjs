import test from 'node:test';
import assert from 'node:assert/strict';
import { pointLongitudeOutsideSegment as outside } from '../tools/candidates/parent-segment-domain.mjs';

// f64 diagnostic tests only: neither a WGSL enclosure nor a skip certificate.
const frame = { anchor: [0, 0, 0], anchorRadius: 1000, east: [1, 0, 0], north: [0, 1, 0], up: [0, 0, 1],
  sinLatitude: 0, cosLatitude: 1, gridOriginX: 1, gridScaleX: 10, width: 3, positionErrorMetres: 0 };
// Most fixtures specify desired total H; convert to stored-frame q.z by
// subtracting anchor.w. Dedicated q=0 tests below exercise the actual offset.
const check = (start, end, options = {}) => {
  const parameters = { ...frame, ...options };
  const stored = p => options.anchor ? p : [p[0], p[1], p[2] - parameters.anchorRadius];
  return outside({ ...parameters, start: stored(start), end: stored(end) });
};
const boundary = Math.tan(0.1) * 100;

test('lower and upper support exclusion requires both endpoints in the same strict half-plane', () => {
  assert.equal(check([-20, 0, 100], [-40, 12, 150]), true);
  assert.equal(check([20, 0, 100], [40, -12, 150]), true);
  assert.equal(check([0, 0, 100], [2, 0, 100]), false);
  assert.equal(check([20, 0, 100], [0, 0, 100]), false);
  assert.equal(check([-20, 0, 100], [0, 0, 100]), false);
  // Both endpoints are outside, but the segment passes through support.
  assert.equal(check([-20, 0, 100], [20, 0, 100]), false);
  assert.equal(check([20, 0, 100], [-20, 0, 100]), false);
});

test('closed support boundaries and positional uncertainty prevent unsafe exclusion', () => {
  for (const sign of [-1, 1]) {
    const p = [sign * boundary, 0, 100];
    assert.equal(check(p, p), false);
    assert.equal(check([sign * (boundary - 0.001), 0, 100], p), false);
    const near = [sign * (boundary + 0.001), 0, 100];
    assert.equal(check(near, near), true);
    assert.equal(check(near, near, { positionErrorMetres: 0.01 }), false);
    const far = [sign * (boundary + 1), 0, 100];
    assert.equal(check(far, far, { positionErrorMetres: 0.01 }), true);
  }
  // A single uncertain endpoint is sufficient to retain the whole segment.
  assert.equal(check([boundary + 10, 0, 100], [boundary + 0.001, 0, 100],
    { positionErrorMetres: 0.01 }), false);
});

test('negative grid scale reverses coordinate sides without changing physical support', () => {
  for (const [start, end] of [[[-20, 0, 100], [-30, 0, 100]],
    [[20, 0, 100], [30, 0, 100]], [[-20, 0, 100], [20, 0, 100]], [[0, 0, 100], [1, 0, 100]]]) {
    assert.equal(check(start, end, { gridScaleX: -10 }), check(start, end));
  }
  const p = [Math.tan(0.1) * 100, 0, 100], n = [-p[0], 0, 100];
  assert.equal(check(p, p, { gridOriginX: 0.5 }), false); // [-.05,.15]
  assert.equal(check(p, p, { gridOriginX: 0.5, gridScaleX: -10 }), true); // [-.15,.05]
  assert.equal(check(n, n, { gridOriginX: 0.5 }), true);
  assert.equal(check(n, n, { gridOriginX: 0.5, gridScaleX: -10 }), false);
});

test('wholly behind projection excludes; crossing/touching its plane remains unknown', () => {
  assert.equal(check([0, 0, -100], [30, 20, -10]), true);
  assert.equal(check([0, 0, -100], [0, 0, 100]), false);
  assert.equal(check([20, 0, 100], [20, 0, -100]), false);
  assert.equal(check([0, 0, -100], [0, 0, 0]), false);
  assert.equal(check([0, 0, -1], [0, 0, -1], { positionErrorMetres: 2 }), false);
  assert.equal(check([20, 0, 0], [30, 0, 0]), false);
});

test('stored q=0 has positive H from mandatory anchorRadius, including meridian plane offsets', () => {
  const atAnchor = { ...frame, start: [0, 0, 0], end: [0, 0, 0] };
  assert.equal(outside(atAnchor), false);
  // h(q)=0 at both endpoints, but total H=1000: these rays are inside support.
  assert.equal(outside({ ...atAnchor, start: [50, 0, 0], end: [60, 0, 0] }), false);
  assert.equal(outside({ ...atAnchor, start: [200, 0, 0], end: [220, 0, 0] }), true);
  assert.equal(outside({ ...atAnchor, start: [-200, 0, 0], end: [-220, 0, 0] }), true);
  assert.equal(outside({ ...atAnchor, start: [50, 0, -900], end: [60, 0, -900] }), true);
  assert.equal(outside({ ...atAnchor, start: [-200, 0, 0], end: [200, 0, 0] }), false);
});

test('stored tilted frame and translation: admitted whole segments exclude dense uncertainty witnesses', () => {
  const angle = 0.4, sinLatitude = Math.sin(angle), cosLatitude = Math.cos(angle);
  const options = { anchor: [6371000, -2000000, 3000000], east: [0, 0, 1],
    north: [-sinLatitude, cosLatitude, 0], up: [cosLatitude, sinLatitude, 0],
    sinLatitude, cosLatitude, positionErrorMetres: 0.2 };
  // c*up-s*north = [1,0,0]; total H includes c*anchorRadius.
  const hOffset = cosLatitude * frame.anchorRadius;
  const world = (x, h) => [options.anchor[0] + h - hOffset, options.anchor[1] + 50, options.anchor[2] + x];
  for (const sign of [-1, 1]) {
    const start = world(sign * 30, 100), end = world(sign * 45, 150);
    assert.equal(check(start, end, options), true);
    for (let i = 0; i <= 64; i++) for (const offset of [[0, 0, 0], [.2, 0, 0], [-.2, 0, 0],
      [0, .2, 0], [0, -.2, 0], [0, 0, .2], [0, 0, -.2]]) {
      const q = start.map((v, j) => v + (end[j] - v) * i / 64 + offset[j] - options.anchor[j]);
      const grid = frame.gridOriginX + Math.atan2(q[2], q[0] + hOffset) * frame.gridScaleX;
      assert.ok(grid < 0 || grid > frame.width - 1);
    }
  }
  assert.equal(check(world(-30, 100), world(30, 100), options), false);
});

test('unsupported angular spans return unknown; malformed input is rejected', () => {
  const valid = { ...frame, start: [20, 0, -900], end: [30, 0, -900] };
  assert.equal(outside({ ...valid, gridScaleX: 1 }), false);
  assert.equal(outside({ ...valid, gridOriginX: 100 }), false);
  for (const patch of [{ start: [NaN, 0, 1] }, { end: [0, Infinity, 1] }, { anchor: [0, 0] },
    { east: [1e13, 0, 0] }, { north: null }, { up: [0, 0, undefined] },
    { anchorRadius: undefined }, { anchorRadius: 0 }, { anchorRadius: -1 },
    { anchorRadius: Infinity }, { anchorRadius: NaN }, { anchorRadius: 1e12 + 1 },
    { sinLatitude: 1.01 }, { cosLatitude: -1.01 }, { sinLatitude: NaN },
    { gridOriginX: Infinity }, { gridScaleX: 0 }, { gridScaleX: NaN },
    { width: 2 }, { width: 1026 }, { width: 3.5 }, { width: '3' },
    { positionErrorMetres: -1 }, { positionErrorMetres: Infinity }, { positionErrorMetres: 1000001 }]) {
    assert.throws(() => outside({ ...valid, ...patch }), TypeError);
  }
});

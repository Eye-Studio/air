import test from 'node:test';
import assert from 'node:assert/strict';
import { createPointHeightField, pointFieldFrameCoordinate } from '../engine/terrain/point-height-field.mjs';
import { pointGridBoxSupport } from '../tools/point-grid-support.mjs';

const smooth = x => { const t = Math.max(0, Math.min(1, x)); return t * t * (3 - 2 * t); };
function fixture(latitude = 0, longitude = 0) {
  const field = createPointHeightField(new Uint8Array(33 * 25 * 4), {
    width: 33, height: 25, grid: 'PixelIsPoint', dataType: 'float32-le', horizontalCrs: 4326,
    verticalCrs: 3855, units: 'metres', origin: [longitude - .16, latitude + .12], step: [.01, -.01],
  }, { blendCells: 4 });
  return field.frame({ radius: 6371000, bodyCenter: [0, 0, 0], renderOrigin: [0, 0, 6371000] });
}
const box = (minimum, maximum = minimum) => ({ minimum, maximum });
function contains(range, value, label) {
  assert.ok(value >= range[0] && value <= range[1], `${label}: ${value} not in ${range}`);
}
function dense(frame, bounds, moat = 4, steps = 10) {
  const support = pointGridBoxSupport(frame, bounds, { moatCells: moat });
  const last = [frame[7] - 1, frame[11] - 1];
  for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps; j++) for (let k = 0; k <= steps; k++) {
    const p = [i, j, k].map((n, axis) => bounds.minimum[axis]
      + (bounds.maximum[axis] - bounds.minimum[axis]) * n / steps);
    const c = pointFieldFrameCoordinate(frame, p);
    let weight = 0, mask = 1;
    if (c) {
      if (support.coordinate) {
        contains(support.coordinate.x, c[0], 'x'); contains(support.coordinate.y, c[1], 'y');
      }
      const inside = c.every((v, axis) => v >= 0 && v <= last[axis]);
      if (inside) {
        assert.ok(support.rectangle);
        contains([support.rectangle.x0, support.rectangle.x1], c[0], 'rectangle x');
        contains([support.rectangle.y0, support.rectangle.y1], c[1], 'rectangle y');
        weight = smooth(Math.min(c[0], last[0] - c[0]) / frame[15])
          * smooth(Math.min(c[1], last[1] - c[1]) / frame[15]);
      } else assert.equal(support.outsidePossible, true);
      const outside = c.map((v, axis) => Math.min(moat, Math.max(-v, v - last[axis], 0)));
      mask = smooth(Math.hypot(...outside) / moat);
    } else assert.equal(support.outsidePossible, true);
    contains(support.weight, weight, 'weight'); contains(support.moatMask, mask, 'moat');
  }
  assert.equal(support.mappingCertificate, false);
  assert.equal(support.portableWgslCertificate, false);
  return support;
}

test('numerical QA dense canonical samples: interior, blend, partial, outside and moat corners', () => {
  const f = fixture();
  for (const b of [box([-100, -100, -20], [100, 100, 20]),
    box([13000, -500, -100], [19000, 500, 100]),
    box([18000, 14000, -20], [23000, 18000, 20]),
    box([30000, 30000, 0], [40000, 40000, 100]),
    box([-20000, -16000, -100], [-16000, -12000, 100])]) dense(f, b);
  const interior = pointGridBoxSupport(f, box([0, 0, 0]));
  assert.ok(interior.weight[0] > .999999);
  assert.equal(interior.moatMask, null);
  assert.equal(interior.fallback, null);
  const absent = pointGridBoxSupport(f, box([100000, 0, 0]), { moatCells: 4 });
  assert.equal(absent.rectangle, null); assert.deepEqual(absent.weight, [0, 0]);
  assert.ok(absent.moatMask[0] > .999999);
});

test('rotated non-equatorial frames and rebased anchors enclose dense points', () => {
  for (const [lat, lon] of [[45, 179.99], [-70, -140], [80, 60]]) {
    const f = fixture(lat, lon);
    const center = Array.from(f.slice(0, 3));
    dense(f, box(center.map(v => v - 4000), center.map(v => v + 4000)), 8);
  }
});

test('closed source boundaries and smooth min-edge peak are retained', () => {
  const f = fixture();
  for (const x of [0, 1e-10, 4, 16, 28, 32, 32 + 1e-10]) {
    const position = [Math.tan((x - f[16]) / f[18]) * f[3], 0, 0];
    dense(f, box(position), 4, 1);
  }
  const b = box([-18000, -14000, 0], [18000, 14000, 0]);
  const support = dense(f, b);
  assert.equal(support.weight[0], 0); assert.equal(support.weight[1], 1);
  assert.deepEqual(support.rectangle, { x0: 0, x1: 32, y0: 0, y1: 24 });
});

test('horizon uncertainty and atan2 denominator uncertainty never guess exclusivity', () => {
  const f = fixture();
  const crossed = dense(f, box([-100, -100, -6371001], [100, 100, -6370999]));
  assert.equal(crossed.coordinate, null);
  assert.deepEqual(crossed.weight, [0, 1]); assert.deepEqual(crossed.moatMask, [0, 1]);
  assert.match(crossed.fallback, /Numerical QA only:.*horizon/);
  const behind = dense(f, box([-10, -10, -6372000], [10, 10, -6371900]));
  assert.equal(behind.rectangle, null); assert.deepEqual(behind.weight, [0, 0]);
  assert.deepEqual(behind.moatMask, [1, 1]);
  const tilted = fixture(45);
  // Positive h with a nonpositive latitude atan2 denominator: full fallback.
  tilted.fill(0, 0, 3); tilted.set([1, 0, 0], 4); tilted.set([0, 1, 0], 8); tilted.set([0, 0, 1], 12);
  const uncertain = pointGridBoxSupport(tilted, box([0, -1000, -6371100]), { moatCells: 4 });
  assert.match(uncertain.fallback, /atan2 denominator/);
  assert.deepEqual(uncertain.weight, [0, 1]); assert.deepEqual(uncertain.moatMask, [0, 1]);
});

test('snapshots and returned descriptors are frozen and do not alias inputs', () => {
  const f = fixture(), frozen = Object.freeze(Array.from(f)), b = box([-10, -20, -30], [10, 20, 30]);
  const support = pointGridBoxSupport(f, b, { moatCells: 4 });
  assert.deepEqual(pointGridBoxSupport(frozen, b, { moatCells: 4 }), support);
  const before = JSON.stringify(support);
  f.fill(0); b.minimum.fill(-1e9); b.maximum.fill(1e9);
  assert.equal(JSON.stringify(support), before);
  for (const value of [support, support.coordinate, support.coordinate.x, support.coordinate.y,
    support.rectangle, support.weight, support.moatMask]) assert.ok(Object.isFrozen(value));
  assert.throws(() => { support.coordinate.x[0] = 1; }, TypeError);
});

test('finite extreme boxes retain full support on arithmetic overflow', () => {
  const support = pointGridBoxSupport(fixture(), box([-Number.MAX_VALUE, -1, -1], [Number.MAX_VALUE, 1, 1]));
  assert.equal(support.coordinate, null);
  assert.deepEqual(support.rectangle, { x0: 0, x1: 32, y0: 0, y1: 24 });
  assert.deepEqual(support.weight, [0, 1]);
  assert.equal(support.moatMask, null);
  assert.equal(support.outsidePossible, true);
  assert.match(support.fallback, /Numerical QA only:.*overflow/);
});

test('malformed boxes, frame values, metadata and moat fail closed', () => {
  const f = fixture(), b = box([0, 0, 0]);
  for (const bad of [null, [], Array.from(f), new Float32Array(31), Object.freeze(Array(32).fill(.1))]) {
    assert.throws(() => pointGridBoxSupport(bad, b));
  }
  for (const [index, value] of [[0, NaN], [3, 0], [7, 2], [11, 25.5], [15, 0], [16, 3],
    [18, 0], [19, 1], [20, 2], [21, 0], [22, 100], [24, -1], [28, 0], [29, 0]]) {
    const bad = f.slice(); bad[index] = value;
    assert.throws(() => pointGridBoxSupport(bad, b), `frame ${index}`);
  }
  for (const bad of [null, {}, box([0, 0]), box([NaN, 0, 0]), box([0, 0, 1], [0, 0, 0]),
    box([0, 0, 0], [0, Infinity, 0])]) assert.throws(() => pointGridBoxSupport(f, bad));
  for (const moatCells of [0, -1, 65, 1.5, NaN, '4']) {
    assert.throws(() => pointGridBoxSupport(f, b, { moatCells }));
  }
  if (typeof SharedArrayBuffer !== 'undefined') {
    const shared = new Float32Array(new SharedArrayBuffer(128)); shared.set(f);
    assert.throws(() => pointGridBoxSupport(shared, b));
  }
});

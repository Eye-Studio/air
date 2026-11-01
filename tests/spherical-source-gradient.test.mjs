import test from 'node:test';
import assert from 'node:assert/strict';
import { boundSphericalSourceGradient as bound } from '../engine/terrain/spherical-source-gradient.mjs';
const RAD = Math.PI / 180;
function fixture(width = 7, height = 5, fn = (x, y) => 100 + 2 * x - 3 * y, Type = Float64Array) {
  return { grid: { horizontalCrs: 4326, verticalCrs: 3855, grid: 'PixelIsPoint', width, height,
    origin: [179.9, 23], step: [.01, -.02],
    samples: Type.from({ length: width * height }, (_, i) => fn(i % width, Math.floor(i / width))) },
    rectangle: { x0: 0, y0: 0, x1: width - 1, y1: height - 1 } };
}
function sample(g, x, y) {
  const i = Math.min(g.width - 2, Math.floor(x)), j = Math.min(g.height - 2, Math.floor(y));
  const u = x - i, v = y - j, at = (a, b) => g.samples[b * g.width + a];
  return (1 - v) * ((1 - u) * at(i, j) + u * at(i + 1, j))
    + v * ((1 - u) * at(i, j + 1) + u * at(i + 1, j + 1));
}

test('planar source has exact metre/radian derivatives, ordered bounds and cell count', () => {
  const o = fixture(), r = bound(o);
  assert.equal(r.maxAbsLatitudeDerivative, 3 / (.02 * RAD));
  assert.equal(r.maxAbsLongitudeDerivative, 2 / (.01 * RAD));
  assert.deepEqual(r.latitudeRadians, [(23 - .08) * RAD, 23 * RAD]);
  assert.deepEqual(r.longitudeRadians, [179.9 * RAD, (179.9 + .06) * RAD]);
  assert.equal(r.minimumHeight, 88); assert.equal(r.maximumHeight, 112); assert.equal(r.cells, 24);
});

test('twisted bilinear cells enclose dense analytic and finite-difference derivatives', () => {
  for (const Type of [Float32Array, Float64Array]) {
    const o = fixture(9, 7, (x, y) => 4 * x * y - 9 * x + 3 * y + Math.sin(x + y), Type), r = bound(o), g = o.grid;
    for (let j = 0; j < g.height - 1; j++) for (let i = 0; i < g.width - 1; i++) {
      const a = g.samples[j * g.width + i], b = g.samples[j * g.width + i + 1];
      const c = g.samples[(j + 1) * g.width + i], d = g.samples[(j + 1) * g.width + i + 1];
      for (let k = 0; k <= 16; k++) {
        const u = k / 16, v = (16 - k) / 16;
        assert.ok(Math.abs(((1 - u) * (c - a) + u * (d - b)) / (g.step[1] * RAD)) <= r.maxAbsLatitudeDerivative * (1 + 1e-14));
        assert.ok(Math.abs(((1 - v) * (b - a) + v * (d - c)) / (g.step[0] * RAD)) <= r.maxAbsLongitudeDerivative * (1 + 1e-14));
      }
      const e = 1e-4, x = i + .37, y = j + .61;
      const lat = (sample(g, x, y + e) - sample(g, x, y - e)) / (2 * e * g.step[1] * RAD);
      const lon = (sample(g, x + e, y) - sample(g, x - e, y)) / (2 * e * g.step[0] * RAD);
      assert.ok(Math.abs(lat) <= r.maxAbsLatitudeDerivative * (1 + 1e-8));
      assert.ok(Math.abs(lon) <= r.maxAbsLongitudeDerivative * (1 + 1e-8));
    }
  }
});

test('interior steep cell is scanned, and a subrectangle excludes unrelated extrema', () => {
  const o = fixture(9, 9, () => 0); o.grid.samples[4 * 9 + 4] = 800;
  const r = bound(o); assert.equal(r.maximumHeight, 800);
  assert.equal(r.maxAbsLatitudeDerivative, 800 / (.02 * RAD));
  assert.equal(r.maxAbsLongitudeDerivative, 800 / (.01 * RAD));
  const flat = bound({ ...o, rectangle: { x0: 0, y0: 0, x1: 2, y1: 2 } });
  assert.equal(flat.maximumHeight, 0); assert.equal(flat.maxAbsLatitudeDerivative, 0); assert.equal(flat.cells, 4);
});

test('output is deeply frozen, contains no source references and survives input mutation', () => {
  const o = fixture(), original = o.grid.samples.slice(), r = bound(o), saved = structuredClone(r);
  assert.deepEqual(o.grid.samples, original);
  o.grid.samples.fill(900); o.grid.origin.fill(0); o.grid.step.fill(1); o.rectangle.x1 = 1;
  assert.deepEqual(r, saved); assert.ok(Object.isFrozen(r));
  assert.ok(Object.isFrozen(r.latitudeRadians)); assert.ok(Object.isFrozen(r.longitudeRadians));
});

test('malformed framing, dimensions, orientation, angular budgets and rectangles reject', () => {
  for (const changes of [{ horizontalCrs: 3857 }, { verticalCrs: 0 }, { grid: 'PixelIsArea' },
    { width: 2 }, { height: 1026 }, { width: 3.5 }, { origin: [0, 86] }, { origin: [361, 0] },
    { origin: [0, -85] }, { origin: [NaN, 0] }, { step: [-.01, -.01] }, { step: [.01, .01] },
    { step: [1, -.01] }, { step: [.01, -2] }, { step: [0, -.01] }, { step: [Number.MIN_VALUE, -.01] },
    { origin: new Float64Array(2) }, { step: [.01] }, { step: [.01, -Infinity] }]) {
    const o = fixture(); Object.assign(o.grid, changes); assert.throws(() => bound(o));
  }
  for (const rectangle of [null, {}, { x0: 0, y0: 0, x1: 0, y1: 1 }, { x0: -1, y0: 0, x1: 2, y1: 2 },
    { x0: 0, y0: 0, x1: 7, y1: 2 }, { x0: 0, y0: 0, x1: 2.5, y1: 2 }]) assert.throws(() => bound({ ...fixture(), rectangle }));
  assert.throws(() => bound());
});

test('wrong, shared, detached and nonfinite samples reject, including poison outside query', () => {
  for (const samples of [[], new Int32Array(35), new Float32Array(34), new Float64Array(new SharedArrayBuffer(35 * 8))]) {
    const o = fixture(); o.grid.samples = samples; assert.throws(() => bound(o), TypeError);
  }
  const detached = fixture(); structuredClone(detached.grid.samples.buffer, { transfer: [detached.grid.samples.buffer] });
  assert.throws(() => bound(detached), TypeError);
  for (const value of [NaN, Infinity, -Infinity]) {
    const o = fixture(); o.grid.samples[34] = value; o.rectangle = { x0: 0, y0: 0, x1: 1, y1: 1 };
    assert.throws(() => bound(o), /Nonfinite/);
  }
  assert.throws(() => bound(fixture(3, 3, x => x === 0 ? -Number.MAX_VALUE : Number.MAX_VALUE)), /overflow/);
});

test('maximum1025 grid is bounded and continuous unwrapped longitude remains valid', () => {
  const o = fixture(1025, 1025, () => 0, Float32Array); o.grid.origin = [179.99, 2.5]; o.grid.step = [5 / 1024, -5 / 1024];
  const r = bound(o); assert.equal(r.cells, 1024 ** 2); assert.equal(r.maxAbsLatitudeDerivative, 0);
  assert.equal(r.longitudeRadians[1], 184.99 * RAD); assert.equal(r.minimumHeight, 0);
});

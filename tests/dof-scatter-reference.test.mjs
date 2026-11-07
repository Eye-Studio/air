import test from 'node:test';
import assert from 'node:assert/strict';
import { scatterDofReference } from '../tools/dof-scatter-reference.mjs';
import { measureDofImpulse } from '../tools/dof-energy-metrics.mjs';

const fixture = (width = 41, height = 41) => ({ width, height,
  rgba: new Float64Array(width * height * 4), radii: new Float64Array(width * height) });
function put(f, x, y, value, radius, channel = 0) {
  f.rgba[(y * f.width + x) * 4 + channel] = value; f.radii[y * f.width + x] = radius;
}
function metrics(f, output, center) {
  const rgba = new Float64Array(output.length * 4);
  output.forEach((v, p) => { rgba[p * 4] = v; });
  return measureDofImpulse({ width: f.width, height: f.height, rgba, center });
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-11, `${a} != ${b}`);

test('interior impulse conserves mass with zero centroid shift for every target radius', () => {
  for (const radius of [0, 0.01, 0.5, 2, 8, 24, 32]) {
    const f = fixture(); put(f, 20, 20, 8, radius);
    const out = scatterDofReference(f), m = metrics(f, out, [20, 20]);
    assert.ok(out instanceof Float64Array); near(m.mass, 8);
    near(m.centroid[0], 20); near(m.centroid[1], 20);
    for (let y = 0; y < 41; y++) for (let x = 0; x < 41; x++) {
      assert.equal(out[y * 41 + x], out[(40 - y) * 41 + x]);
      assert.equal(out[y * 41 + x], out[y * 41 + 40 - x]);
    }
  }
});

test('translated source reproduces the stencil exactly; small radius has hand-counted weights', () => {
  const a = fixture(), b = fixture(); put(a, 19, 19, 1, 8); put(b, 20, 21, 1, 8);
  const x = scatterDofReference(a), y = scatterDofReference(b);
  for (let py = 0; py < 39; py++) for (let px = 0; px < 40; px++)
    assert.equal(x[py * 41 + px], y[(py + 2) * 41 + px + 1]);
  const small = fixture(3, 3); put(small, 1, 1, 1, 1);
  const out = scatterDofReference(small);
  // Radius-half .5 disc lies entirely in its source pixel.
  assert.equal(out[4], 1); assert.equal(out.reduce((s, v) => s + v, 0), 1);
});

test('mixed radii and channels scatter independently without alpha weighting or input mutation', () => {
  const f = fixture(), a = fixture(), b = fixture();
  put(f, 18, 20, 2, 2); put(a, 18, 20, 2, 2);
  put(f, 23, 20, 6, 24); put(b, 23, 20, 6, 24);
  put(f, 10, 10, 9, 0, 2); f.rgba[3] = 100;
  const before = f.rgba.slice(), radii = f.radii.slice();
  const mixed = scatterDofReference(f), aa = scatterDofReference(a), bb = scatterDofReference(b);
  mixed.forEach((v, i) => near(v, aa[i] + bb[i]));
  near(mixed.reduce((s, v) => s + v, 0), 8);
  const blue = scatterDofReference({ ...f, channel: 2 });
  assert.equal(blue[10 * 41 + 10], 9); assert.equal(blue.reduce((s, v) => s + v, 0), 9);
  assert.deepEqual(f.rgba, before); assert.deepEqual(f.radii, radii);
});

test('screen clipping loses energy rather than renormalizing, and radius zero is exact identity', () => {
  const corner = fixture(); put(corner, 0, 0, 1, 8);
  const mass = scatterDofReference(corner).reduce((s, v) => s + v, 0);
  assert.ok(mass > 0.25 && mass < 0.5);
  for (const [width, height] of [[1, 1], [1, 9], [9, 1], [3, 2]]) {
    const f = fixture(width, height);
    for (let p = 0; p < width * height; p++) f.rgba[p * 4] = p / 8;
    assert.deepEqual([...scatterDofReference(f)], Array.from({ length: width * height }, (_, p) => p / 8));
  }
});

test('invalid extents, channels, nonfinite values, shared/sparse arrays and excess work reject', () => {
  const f = fixture(2, 2);
  for (const more of [{ width: 0 }, { width: 1.5 }, { height: Infinity }, { width: 65537 },
    { channel: 3 }, { radii: [] }, { rgba: Array(16) }, { radii: Array(4) },
    { rgba: new Float64Array(new SharedArrayBuffer(128)) }])
    assert.throws(() => scatterDofReference({ ...f, ...more }));
  for (const invalid of [-1, NaN, Infinity, 33]) {
    const bad = fixture(2, 2); bad.radii[0] = invalid;
    assert.throws(() => scatterDofReference(bad));
  }
  for (const invalid of [-1, NaN, Infinity]) {
    const bad = fixture(2, 2); bad.rgba[3] = invalid;
    assert.throws(() => scatterDofReference(bad));
  }
  const large = fixture(256, 256); large.radii.fill(32);
  for (let p = 0; p < 65536; p++) large.rgba[p * 4] = 1;
  assert.throws(() => scatterDofReference(large), /bounded.*work/);
});

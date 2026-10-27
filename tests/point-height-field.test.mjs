import test from 'node:test';
import assert from 'node:assert/strict';
import { createPointHeightField, pointFieldFrameCoordinate } from '../engine/terrain/point-height-field.mjs';

const RAD = Math.PI / 180;
function fixture({ width = 9, height = 7, origin = [37.5, 55.8], step = [1 / 2400, -1 / 3600] } = {}) {
  const bytes = new Uint8Array(width * height * 4), view = new DataView(bytes.buffer);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) view.setFloat32(4 * (y * width + x), x + 10 * y, true);
  const metadata = { width, height, origin, step, grid: 'PixelIsPoint', dataType: 'float32-le',
    horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' };
  return { bytes, metadata, field: createPointHeightField(bytes, metadata, { blendCells: 2 }) };
}
function position(latitude, longitude, radius) {
  const p = latitude * RAD, l = longitude * RAD;
  return [radius * Math.cos(p) * Math.sin(l), radius * Math.sin(p), radius * Math.cos(p) * Math.cos(l)];
}
test('non-square point postings have no half-cell shift and owned immutable samples', () => {
  const { field, bytes, metadata } = fixture();
  for (const [x, y] of [[0, 0], [4, 3], [8, 6], [2.25, 4.5]]) {
    const sample = field.sample(metadata.origin[1] + y * metadata.step[1], metadata.origin[0] + x * metadata.step[0]);
    assert.ok(Math.abs(sample.height - (x + 10 * y)) < 1e-7);
    assert.equal(sample.weight === 0, x === 0 || x === 8 || y === 0 || y === 6);
  }
  assert.equal(field.sample(56, 37.5), null);
  bytes.fill(0); field.copySamples().fill(0);
  assert.ok(field.sample(...[field.center[1], field.center[0]]).height > 0);
  assert.deepEqual(field.maximumNeighborDelta, [1, 10]);
});
test('point field preserves longitude wrap through the dateline', () => {
  const { field } = fixture({ origin: [179.999, 10] });
  assert.deepEqual(field.sample(9.9995, -179.9995), field.sample(9.9995, 180.0005));
});
test('invalid CRS, dimensions, nodata and underspecified blend fail before publication', () => {
  const { bytes, metadata } = fixture();
  for (const patch of [{ grid: 'PixelIsArea' }, { verticalCrs: 0 }, { horizontalCrs: 3857 },
    { width: 1 }, { step: [NaN, -1 / 3600] }, { origin: [0, 90] }, { units: 'feet' }]) {
    assert.throws(() => createPointHeightField(bytes, { ...metadata, ...patch }, { blendCells: 2 }));
  }
  for (const blendCells of [0, NaN, Infinity, 4]) assert.throws(() => createPointHeightField(bytes, metadata, { blendCells }));
  new DataView(bytes.buffer).setFloat32(0, NaN, true);
  assert.throws(() => createPointHeightField(bytes, metadata, { blendCells: 2 }), /elevation/);
});

for (const latitude of [-70, -10, 0, 46.5, 55.75, 80]) {
  test(`camera-relative point field at latitude ${latitude}, including astronomical translation`, () => {
    const radius = 6371000, { field } = fixture({ width: 513, height: 513,
      origin: [179.95, latitude + 256 / 3600], step: [1 / 2400, -1 / 3600] });
    const anchor = position(field.center[1], field.center[0], radius);
    for (const center of [[0, 0, 0], [149597870700, -1e10, 3e10]]) {
      const renderOrigin = center.map((v, i) => v + anchor[i] + [400, 1500, -300][i]);
      const frame = field.frame({ radius, bodyCenter: center, renderOrigin });
      assert.equal(frame.byteLength, 128);
      for (const [x, y] of [[0, 0], [256, 256], [512, 512], [37.125, 300.75]]) {
        const lat = field.center[1] + (y - 256) * field.step[1];
        const lon = field.center[0] + (x - 256) * field.step[0];
        for (const altitude of [0, 4200]) {
          const relative = position(lat, lon, radius + altitude).map((v, i) => Math.fround((center[i] - renderOrigin[i]) + v));
          const actual = pointFieldFrameCoordinate(frame, relative);
          assert.ok(actual && Math.abs(actual[0] - x) < .001 && Math.abs(actual[1] - y) < .001,
            `${x},${y}: ${actual}`);
        }
      }
    }
  });
}

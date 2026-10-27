import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleWorldcoverWindow, validateWorldcoverImage } from '../tools/cook-worldcover-tile.mjs';

test('independent four texel RGB reflectance is interpolated before sRGB transfer', () => {
  const raster = new Uint16Array([
    100, 200, 300, 0, 300, 400, 500, 0,
    500, 600, 700, 0, 700, 800, 900, 0,
  ]);
  const sample = { raster, window: [0, 0, 2, 2], origin: [9, 47], resolution: [1 / 12000, -1 / 12000] };
  const color = sampleWorldcoverWindow(sample, 47 - 1 / 12000, 9 + 1 / 12000);
  for (const [actual, expected] of color.map((value, i) => [value, [.06, .05, .04, 1][i]]))
    assert.ok(Math.abs(actual - expected) < 1e-11);
  const center = sampleWorldcoverWindow(sample, 47 - .5 / 12000, 9 + .5 / 12000);
  for (const [actual, expected] of center.map((value, i) => [value, [.03, .02, .01, 1][i]]))
    assert.ok(Math.abs(actual - expected) < 1e-11);
});

test('nodata cannot silently become opaque black; missing decoded halo rejects', () => {
  const raster = new Uint16Array([0, 0, 0, 7000, 1000, 1000, 1000, 0,
    1000, 1000, 1000, 0, 1000, 1000, 1000, 0]);
  const sample = { raster, window: [0, 0, 2, 2], origin: [9, 47], resolution: [1 / 12000, -1 / 12000] };
  const color = sampleWorldcoverWindow(sample, 47 - 1 / 12000, 9 + 1 / 12000);
  assert.ok(Math.abs(color[3] - .75) < 1e-10);
  assert.throws(() => sampleWorldcoverWindow(sample, 46.5, 9.5), /halo/);
  assert.throws(() => sampleWorldcoverWindow({ ...sample, raster: new Uint16Array(4) }, 47, 9), /window/);
});

test('rejects plausible but wrong projection, grid, raster convention and bands', () => {
  const source = { bounds: { west: 9, north: 47 } };
  const image = { getWidth: () => 12000, getHeight: () => 12000, getSamplesPerPixel: () => 4,
    getGeoKeys: () => ({ GeographicTypeGeoKey: 4326, GTRasterTypeGeoKey: 1 }),
    getOrigin: () => [9, 47], getResolution: () => [1 / 12000, -1 / 12000],
    getGDALNoData: () => 0, getBitsPerSample: () => 16, getSampleFormat: () => 1 };
  validateWorldcoverImage(image, source);
  for (const override of [{ getWidth: () => 10980 }, { getSamplesPerPixel: () => 3 },
    { getOrigin: () => [9, 46] }, { getResolution: () => [10, -10] },
    { getGeoKeys: () => ({ GeographicTypeGeoKey: 32632, GTRasterTypeGeoKey: 1 }) },
    { getGeoKeys: () => ({ GeographicTypeGeoKey: 4326, GTRasterTypeGeoKey: 2 }) },
    { getBitsPerSample: () => 8 }, { getSampleFormat: () => 3 }, { getGDALNoData: () => null }])
    assert.throws(() => validateWorldcoverImage({ ...image, ...override }, source), /mismatch/);
});

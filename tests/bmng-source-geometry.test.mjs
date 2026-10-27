import test from 'node:test';
import assert from 'node:assert/strict';
import { BMNG_IDS, validateBmngGeometry } from '../tools/acquire-bmng-global.mjs';
import { includeReleaseAsset } from '../tools/terrain-release-assets.mjs';

function fixture(id, overrides = {}) {
  const column = id.charCodeAt(0) - 65, row = Number(id[1]) - 1;
  const directory = { SamplesPerPixel: 3, PhotometricInterpretation: 2, BitsPerSample: [8, 8, 8] };
  return { getOrigin: () => [-180 + column * 90, 90 - row * 90, 0],
    getResolution: () => [1 / 240, -1 / 240, 0], getWidth: () => 21600, getHeight: () => 21600,
    getGeoKeys: () => ({ GeographicTypeGeoKey: 4326, GTRasterTypeGeoKey: 1 }),
    getFileDirectory: () => ({ getValue: key => directory[key] }), ...overrides };
}

test('eight full-resolution BMNG source quarters cover the entire planet without gaps', () => {
  assert.equal(BMNG_IDS.length, 8);
  let area = 0;
  for (const id of BMNG_IDS) {
    const { bounds, spacingDegrees } = validateBmngGeometry(fixture(id), id);
    assert.equal(spacingDegrees, 1 / 240);
    assert.equal(bounds.east - bounds.west, 90);
    assert.equal(bounds.north - bounds.south, 90);
    area += 90 * 90;
  }
  assert.equal(area, 360 * 180);
  assert.deepEqual(validateBmngGeometry(fixture('C1'), 'C1').bounds,
    { west: 0, east: 90, north: 90, south: 0 });
});

test('wrong georeference, sample encoding and raster registration fail before consumption', () => {
  for (const image of [fixture('C1', { getWidth: () => 5400 }),
    fixture('C1', { getOrigin: () => [90, 90, 0] }),
    fixture('C1', { getResolution: () => [1 / 60, -1 / 60, 0] }),
    fixture('C1', { getGeoKeys: () => ({ GeographicTypeGeoKey: 3857, GTRasterTypeGeoKey: 1 }) }),
    fixture('C1', { getGeoKeys: () => ({ GeographicTypeGeoKey: 4326, GTRasterTypeGeoKey: 2 }) }),
    fixture('C1', { getFileDirectory: () => ({ getValue: () => 0 }) })]) {
    assert.throws(() => validateBmngGeometry(image, 'C1'), /geometry\/encoding/);
  }
  assert.throws(() => validateBmngGeometry(fixture('C1'), 'Z9'), /tile ID/);
});

test('raw photographic archives and working checkpoints never leak into web releases', () => {
  for (const suffix of ['source', 'source/test.tif', 'source/test.part', 'tiles/rows', 'tiles/rows/7/1.json']) {
    assert.equal(includeReleaseAsset(`assets/world/imagery/nasa-bmng-august/${suffix}`), false);
  }
  for (const suffix of ['tiles', 'tiles/7', 'tiles/7/1', 'tiles/7/1/2.jpg', 'tiles/columns', 'tiles/columns/7']) {
    assert.equal(includeReleaseAsset(`assets/world/imagery/nasa-bmng-august/${suffix}`), false, 'v2 paths are generated compatibility links, not duplicate copies');
  }
});

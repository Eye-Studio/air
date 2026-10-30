import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { GeoTIFFImage } from 'geotiff';
import { sampleWorldcoverWindow, validateWorldcoverImage, validateWorldcoverBands,
  RECIPE, ANNUAL_RECIPE } from '../tools/cook-worldcover-tile.mjs';
import { pinnedWorldcoverMetadata } from './fixtures/worldcover-gdal-metadata.mjs';

test('independent four texel RGB reflectance is interpolated before sRGB transfer', () => {
  const raster = new Uint16Array([
    100, 200, 300, 0, 300, 400, 500, 0,
    500, 600, 700, 0, 700, 800, 900, 0,
  ]);
  const sample = { raster, window: [0, 0, 2, 2], origin: [9, 47], resolution: [1 / 12000, -1 / 12000] };
  const color = sampleWorldcoverWindow(sample, 47 - 1 / 12000, 9 + 1 / 12000);
  for (const [actual, expected] of color.map((value, i) => [value, [.04, .05, .06, 1][i]]))
    assert.ok(Math.abs(actual - expected) < 1e-11);
  const center = sampleWorldcoverWindow(sample, 47 - .5 / 12000, 9 + .5 / 12000);
  for (const [actual, expected] of center.map((value, i) => [value, [.01, .02, .03, 1][i]]))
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

test('physical band validator awaits the actual GeoTIFF GDAL metadata parser', async () => {
  let loaded = false;
  const image = {
    fileDirectory: {
      hasTag: tag => tag === 'GDAL_METADATA',
      async loadValue() {
        await new Promise(resolve => setImmediate(resolve));
        loaded = true;
        return `<GDALMetadata><Item name="bands">${pinnedWorldcoverMetadata.bands}</Item></GDALMetadata>`;
      },
    },
    getGDALMetadata: GeoTIFFImage.prototype.getGDALMetadata,
  };
  const validation = validateWorldcoverBands(image);
  assert.equal(loaded, false);
  await validation;
  assert.equal(loaded, true);
  await validateWorldcoverBands({ async getGDALMetadata() {
    return { bands: '  band 1 : b04 ( red ) ,\n BAND 2: B03 (GREEN), band 3: b02 (Blue), Band 4: b08 (infrared)  ' };
  } });
});

test('physical band validator fails closed without guessing or reordering', async () => {
  for (const metadata of [null, {}, { bands: null }, { bands: ['B04', 'B03', 'B02', 'B08'] },
    { bands: 'B04,B03,B02,B08' },
    { bands: 'Band 1: B02 (Blue), Band 2: B03 (Green), Band 3: B04 (Red), Band 4: B08 (Infrared)' },
    { bands: pinnedWorldcoverMetadata.bands.replace('B08', 'B8') },
    { bands: pinnedWorldcoverMetadata.bands.replace('B04 (Red)', 'B04 (Blue)') },
    { bands: pinnedWorldcoverMetadata.bands + ', Band 5: B11 (SWIR)' }]) {
    await assert.rejects(validateWorldcoverBands({ async getGDALMetadata() { return metadata; } }), /bands metadata/);
  }
  await assert.rejects(validateWorldcoverBands({ async getGDALMetadata() { throw Error('metadata IO failed'); } }), /metadata IO failed/);
});

test('new exported cook recipes invalidate the old blue-channel assets', () => {
  assert.equal(RECIPE, 'worldcover2021-erp-rgbnir-bilinear-linear-srgb-alpha-png-v2');
  assert.equal(ANNUAL_RECIPE, 'worldcover2021-2020-erp-rgbnir-overview-linear-srgb-alpha-png-v3');
});

test('production crop awaits physical band validation before selecting or reading rasters', async () => {
  const source = await readFile(new URL('../tools/cook-worldcover-tile.mjs', import.meta.url), 'utf8');
  const crop = source.slice(source.indexOf('async function readWorldcoverCrop('), source.indexOf('async function immutable('));
  assert.match(crop, /const base = await tiff\.getImage\(\); validateWorldcoverImage\(base, address\);\s*await validateWorldcoverBands\(base\);\s*const images = \[base\];/);
  assert.ok(crop.indexOf('await validateWorldcoverBands(base)') < crop.indexOf('await image.readRasters('));
});

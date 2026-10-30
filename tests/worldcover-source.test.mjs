import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORLDCOVER_SOURCE,
  worldcoverTileAt,
  worldcoverOutputTileAt,
  worldcoverPixelToLinearRgba,
  worldcoverPixelToSrgbRgba,
  srgbEncodeLinear,
} from '../engine/world/worldcover-source.mjs';

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-12,
  `${actual} != ${expected}`);

test('output defaults to zoom12 ERP 2:1 with independent exact bounds', () => {
  assert.deepEqual(worldcoverOutputTileAt(0, 0), {
    key: 'imagery/12/4096/2048', zoom: 12, x: 4096, y: 2048,
    bounds: { latMin: -0.0439453125, latMax: 0, lonMin: 0, lonMax: 0.0439453125 },
  });
  assert.deepEqual(worldcoverOutputTileAt(45, 90, 8), {
    key: 'imagery/8/384/64', zoom: 8, x: 384, y: 64,
    bounds: { latMin: 44.296875, latMax: 45, lonMin: 90, lonMax: 90.703125 },
  });
});

test('output dateline wraps and poles clamp independently of source coverage', () => {
  for (const lon of [-900, -540, -180, 180, 540, 900]) {
    assert.equal(worldcoverOutputTileAt(0, lon, 8).key, 'imagery/8/0/128');
  }
  assert.equal(worldcoverOutputTileAt(0, 179.999, 8).x, 511);
  assert.deepEqual(worldcoverOutputTileAt(90, -180, 8), {
    key: 'imagery/8/0/0', zoom: 8, x: 0, y: 0,
    bounds: { latMin: 89.296875, latMax: 90, lonMin: -180, lonMax: -179.296875 },
  });
  const south = worldcoverOutputTileAt(-90, 0, 14);
  assert.equal(south.y, 16383);
  assert.equal(south.x, 16384);
  assert.equal(south.bounds.latMin, -90);
  assert.equal(south.bounds.latMax, -89.989013671875);
  assert.equal(worldcoverTileAt(90, -180), null);
  assert.equal(worldcoverTileAt(-90, 0), null);
  assert.equal(worldcoverOutputTileAt(0, 720, 8).x, 256);
  assert.equal(worldcoverOutputTileAt(45, 450, 8).x, 384);
});

test('output exact interior edges select east/south, neighboring points select adjacent tiles', () => {
  assert.equal(worldcoverOutputTileAt(45, 90, 8).key, 'imagery/8/384/64');
  assert.equal(worldcoverOutputTileAt(45 + 1e-8, 90 - 1e-8, 8).key, 'imagery/8/383/63');
  assert.equal(worldcoverOutputTileAt(45 - 1e-8, 90 + 1e-8, 8).key, 'imagery/8/384/64');
  assert.equal(worldcoverOutputTileAt(-45, -90, 8).key, 'imagery/8/128/192');
});

test('output rejects invalid zoom and coordinates rather than implying source coverage', () => {
  for (const zoom of [7, 15, -1, 8.5]) {
    assert.throws(() => worldcoverOutputTileAt(0, 0, zoom), RangeError);
  }
  for (const zoom of [NaN, Infinity, -Infinity, '12', null]) {
    assert.throws(() => worldcoverOutputTileAt(0, 0, zoom), TypeError);
  }
  for (const lat of [-90.0001, 90.0001]) {
    assert.throws(() => worldcoverOutputTileAt(lat, 0), RangeError);
  }
  for (const value of [NaN, Infinity, -Infinity, '0', null, undefined]) {
    assert.throws(() => worldcoverOutputTileAt(value, 0), TypeError);
    assert.throws(() => worldcoverOutputTileAt(0, value), TypeError);
  }
});

test('known Alpine address uses latitude row and southwest integer bounds', () => {
  assert.deepEqual(worldcoverTileAt(46.5, 9.5), {
    id: 'N46E009', south: 46, west: 9,
    bounds: { west: 9, south: 46, east: 10, north: 47 },
    url: 'https://esa-worldcover-s2.s3.eu-central-1.amazonaws.com/rgbnir/2021/N46/ESA_WorldCover_10m_2021_v200_N46E009_S2RGBNIR.tif',
  });
  assert.equal(worldcoverTileAt(9.5, 46.5).id, 'N09E046');
});

test('negative degrees floor southwest, not truncate; exact edges are half-open', () => {
  for (const [lat, lon, id, bounds] of [
    [-0.1, -0.1, 'S01W001', { west: -1, south: -1, east: 0, north: 0 }],
    [-46.5, -9.5, 'S47W010', { west: -10, south: -47, east: -9, north: -46 }],
    [-46, -9, 'S46W009', { west: -9, south: -46, east: -8, north: -45 }],
    [0, 0, 'N00E000', { west: 0, south: 0, east: 1, north: 1 }],
  ]) {
    const tile = worldcoverTileAt(lat, lon);
    assert.equal(tile.id, id);
    assert.deepEqual(tile.bounds, bounds);
    assert.ok(tile.url.includes(`/${id.slice(0, 3)}/`));
  }
  assert.equal(worldcoverTileAt(-0, -0).id, 'N00E000');
});

test('longitude wraps canonically at the dateline and across revolutions', () => {
  for (const lon of [-900, -540, -180, 180, 540, 900]) {
    assert.equal(worldcoverTileAt(1, lon).id, 'N01W180');
  }
  assert.equal(worldcoverTileAt(1, 179.999).id, 'N01E179');
  assert.equal(worldcoverTileAt(1, 360).id, 'N01E000');
  assert.equal(worldcoverTileAt(1, -360).id, 'N01E000');
  assert.equal(worldcoverTileAt(46.5, 729.5).id, 'N46E009');
  assert.equal(worldcoverTileAt(1, -360.1).id, 'N01W001');
  assert.equal(worldcoverTileAt(1, -Number.EPSILON).id, 'N01W001');
});

test('actual latitude coverage excludes poles and upper edge; invalid input returns null', () => {
  assert.equal(worldcoverTileAt(-60, 0).id, 'S60E000');
  assert.equal(worldcoverTileAt(82.999999, 0).id, 'N82E000');
  for (const lat of [-90, -60.000001, 83, 89, 90, 100, NaN, Infinity, -Infinity, '46', null]) {
    assert.equal(worldcoverTileAt(lat, 0), null);
  }
  for (const lon of [NaN, Infinity, -Infinity, '9', null, undefined]) {
    assert.equal(worldcoverTileAt(46, lon), null);
  }
});

test('metadata pins physical TIFF band order, raw radiometry, attribution, and display recipe', () => {
  assert.deepEqual(WORLDCOVER_SOURCE.bands, ['B04', 'B03', 'B02', 'B08']);
  assert.deepEqual(WORLDCOVER_SOURCE.bandNames, ['red', 'green', 'blue', 'nir']);
  assert.deepEqual(WORLDCOVER_SOURCE.recipe.rgbBandIndices, [0, 1, 2]);
  assert.equal(WORLDCOVER_SOURCE.recipe.id, 'worldcover2021-rgbnir-reflectance-srgb-v2');
  assert.equal(WORLDCOVER_SOURCE.scale, 0.0001);
  assert.equal(WORLDCOVER_SOURCE.nodata, 0);
  assert.equal(WORLDCOVER_SOURCE.license, 'CC-BY-4.0');
  assert.match(WORLDCOVER_SOURCE.attribution, /ESA WorldCover project 2021/);
  assert.match(WORLDCOVER_SOURCE.attribution, /Copernicus Sentinel data \(2021\)/);
  assert.equal(WORLDCOVER_SOURCE.recipe.gain, 1);
  assert.equal(WORLDCOVER_SOURCE.recipe.white, 1);
});

test('physical RGB stays B04/B03/B02 and preserves linear reflectance without gain', () => {
  const raw = new Uint16Array([3000, 1000, 100, 9000]);
  assert.deepEqual(worldcoverPixelToLinearRgba(raw), [0.3, 0.1, 0.01, 1]);
  assert.deepEqual(worldcoverPixelToSrgbRgba(raw), [149, 89, 25, 255]);
  assert.deepEqual(Array.from(raw), [3000, 1000, 100, 9000]);
  assert.deepEqual(worldcoverPixelToSrgbRgba([3000, 1000, 100, 0]), [149, 89, 25, 255]);
});

test('black visible nodata is transparent independently of NIR; dark partial zeros survive', () => {
  for (const nir of [0, 10000, 65535]) {
    assert.deepEqual(worldcoverPixelToLinearRgba([0, 0, 0, nir]), [0, 0, 0, 0]);
    assert.deepEqual(worldcoverPixelToSrgbRgba([0, 0, 0, nir]), [0, 0, 0, 0]);
  }
  assert.deepEqual(worldcoverPixelToLinearRgba([0, 0, 1, 0]), [0, 0, 0.0001, 1]);
  assert.deepEqual(worldcoverPixelToSrgbRgba([0, 0, 1, 0]), [0, 0, 0, 255]);
  assert.deepEqual(worldcoverPixelToSrgbRgba([0, 10, 0, 0]), [0, 3, 0, 255]);
});

test('known sRGB transfer values, toe, and display saturation', () => {
  near(srgbEncodeLinear(0), 0);
  near(srgbEncodeLinear(0.001), 0.01292);
  near(srgbEncodeLinear(0.0031308), 0.040449936);
  near(srgbEncodeLinear(0.18), 0.46135612950044164);
  near(srgbEncodeLinear(0.5), 0.7353569830524495);
  near(srgbEncodeLinear(1), 1);
  near(srgbEncodeLinear(6.5535), 1);
  const linear = worldcoverPixelToLinearRgba([10000, 3000, 65535, 0]);
  near(linear[0], 1);
  near(linear[2], 6.5535);
  assert.deepEqual(worldcoverPixelToSrgbRgba([10000, 3000, 65535, 0]), [255, 149, 255, 255]);
});

test('malformed pixels and invalid samples reject, including invalid NIR on nodata', () => {
  for (const raw of [null, undefined, [], [1, 2, 3], [1, 2, 3, 4, 5]]) {
    assert.throws(() => worldcoverPixelToLinearRgba(raw), TypeError);
  }
  for (const bad of [-1, NaN, Infinity, -Infinity, 65536, 0.5, '1', undefined]) {
    for (let channel = 0; channel < 4; channel++) {
      const raw = [0, 0, 0, 0];
      raw[channel] = bad;
      assert.throws(() => worldcoverPixelToLinearRgba(raw), RangeError);
      assert.throws(() => worldcoverPixelToSrgbRgba(raw), RangeError);
    }
  }
  for (const bad of [-0.01, NaN, Infinity, -Infinity, '1', null]) {
    assert.throws(() => srgbEncodeLinear(bad), RangeError);
  }
});

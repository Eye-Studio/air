import test from 'node:test';
import assert from 'node:assert/strict';
import {
  copernicusTileAt,
  validateCopernicusImage,
  sampleCopernicusWindow,
} from '../engine/terrain/copernicus-source.mjs';

for (const [lat, lon, south, west] of [
  [46.5, 9.5, 46, 9], [47, 9, 46, 9],
  [47 - 1e-7, 9 - 1e-7, 46, 8], [47 + 1e-7, 9 + 1e-7, 47, 9],
  [-46.5, -9.5, -47, -10], [-46, -9, -47, -9],
  [-46 - 1e-7, -9 - 1e-7, -47, -10], [-46 + 1e-7, -9 + 1e-7, -46, -9],
  [0, 0, -1, 0], [-0, -0, -1, 0], [90, 179.9, 89, 179],
  [-89.999, -179.9, -90, -180],
]) {
  test(`point ownership at (${lat}, ${lon}) is south=${south}, west=${west}`, () => {
    const address = copernicusTileAt(lat, lon);
    assert.equal(address.south, south);
    assert.equal(address.west, west);
    assert.deepEqual(address.bounds, { south, north: south + 1, west, east: west + 1 });
  });
}

for (const [lon, west] of [
  [180, -180], [-180, -180], [540, -180], [-540, -180],
  [181, -179], [-181, 179], [360000000000009, 9],
  [1e20, -80], [-1e20, 80],
]) {
  test(`longitude ${lon} wraps to tile west ${west}`, () => {
    assert.equal(copernicusTileAt(46.5, lon).west, west);
  });
}

test('30m and 90m names encode posting and signed padded coordinates', () => {
  for (const [resolution, code] of [[30, '10'], [90, '30']]) {
    for (const [lat, lon, suffix] of [
      [46.5, 9.5, 'N46_00_E009_00'], [-0.5, -0.5, 'S01_00_W001_00'],
    ]) {
      const address = copernicusTileAt(lat, lon, resolution);
      const id = `Copernicus_DSM_COG_${code}_${suffix}_DEM`;
      assert.equal(address.id, id);
      assert.equal(address.resolution, resolution);
      assert.equal(address.url, `https://copernicus-dem-${resolution}m.s3.amazonaws.com/${id}/${id}.tif`);
    }
  }
});

test('south pole has no owning point tile', () => {
  assert.equal(copernicusTileAt(-90, 9), null);
  assert.equal(copernicusTileAt(-90, 1e20, 90), null);
});

test('tile lookup rejects non-finite and non-number coordinates', () => {
  for (const invalid of [NaN, Infinity, -Infinity, undefined, null, '46', {}, 1n]) {
    assert.throws(() => copernicusTileAt(invalid, 9), TypeError);
    assert.throws(() => copernicusTileAt(46, invalid), TypeError);
  }
});

test('tile lookup rejects latitude outside poles and unsupported resolutions', () => {
  for (const lat of [-90.00001, 90.00001]) {
    assert.throws(() => copernicusTileAt(lat, 9), RangeError);
  }
  for (const resolution of [0, -30, 10, 60, '30', null, NaN, Infinity]) {
    assert.throws(() => copernicusTileAt(46, 9, resolution), RangeError);
  }
});

// These metadata fixtures are fixed independently of tile lookup and the validator.
const alpineAddress = { resolution: 30, bounds: { west: 9, north: 47 } };
const moscowAddress = { resolution: 30, bounds: { west: 37, north: 56 } };
function imageMock(overrides = {}) {
  const data = {
    origin: [9, 47, 0], resolution: [1 / 3600, -1 / 3600, 0],
    width: 3600, height: 3600, samples: 1, bits: 32, format: 3,
    keys: { GTModelTypeGeoKey: 2, GeographicTypeGeoKey: 4326, GTRasterTypeGeoKey: 2 }, nodata: null,
    ...overrides,
  };
  return {
    getOrigin: () => data.origin, getResolution: () => data.resolution,
    getWidth: () => data.width, getHeight: () => data.height,
    getSamplesPerPixel: () => data.samples,
    getBitsPerSample: (band) => { assert.equal(band, 0); return data.bits; },
    getSampleFormat: (band) => { assert.equal(band, 0); return data.format; },
    getGeoKeys: () => data.keys, getGDALNoData: () => data.nodata,
  };
}

test('accepts actual N46E009 3600x3600 point geometry', () => {
  assert.deepEqual(validateCopernicusImage(imageMock(), alpineAddress), {
    origin: [9, 47, 0], resolution: [1 / 3600, -1 / 3600, 0],
    sourceWidth: 3600, sourceHeight: 3600, nodata: null,
  });
});

test('accepts actual N55E037 2400x3600 non-square posting', () => {
  assert.deepEqual(validateCopernicusImage(imageMock({
    origin: [37, 56, 0], width: 2400, resolution: [1 / 2400, -1 / 3600, 0],
  }), moscowAddress), {
    origin: [37, 56, 0], resolution: [1 / 2400, -1 / 3600, 0],
    sourceWidth: 2400, sourceHeight: 3600, nodata: null,
  });
});

test('accepts 90m geometry with 800x1200 posting', () => {
  const result = validateCopernicusImage(imageMock({
    origin: [37, 56, 0], width: 800, height: 1200,
    resolution: [1 / 800, -1 / 1200, 0],
  }), { ...moscowAddress, resolution: 90 });
  assert.equal(result.sourceWidth, 800);
  assert.equal(result.sourceHeight, 1200);
});

for (const [name, overrides] of [
  ['area raster', { keys: { GeographicTypeGeoKey: 4326, GTRasterTypeGeoKey: 1 } }],
  ['wrong projection', { keys: { GeographicTypeGeoKey: 3857, GTRasterTypeGeoKey: 2 } }],
  ['missing geographic CRS', { keys: { GTRasterTypeGeoKey: 2 } }],
  ['wrong width', { width: 3601 }], ['wrong height', { height: 3601 }],
  ['multiple bands', { samples: 2 }], ['wrong bits', { bits: 16 }],
  ['integer format', { format: 1 }],
  ['half-cell longitude origin', { origin: [9 + 1 / 7200, 47, 0] }],
  ['half-cell latitude origin', { origin: [9, 47 - 1 / 7200, 0] }],
  ['wrong x posting', { resolution: [1 / 2400, -1 / 3600, 0] }],
  ['wrong y posting', { resolution: [1 / 3600, -1 / 2400, 0] }],
  ['reversed y posting', { resolution: [1 / 3600, 1 / 3600, 0] }],
  ['NaN x posting', { resolution: [NaN, -1 / 3600, 0] }],
  ['NaN y posting', { resolution: [1 / 3600, NaN, 0] }],
  ['string nodata', { nodata: '-32767' }],
]) {
  test(`image validation rejects ${name}`, () => {
    assert.throws(() => validateCopernicusImage(imageMock(overrides), alpineAddress), /Copernicus/);
  });
}

test('image validation preserves numeric, NaN and null nodata metadata', () => {
  for (const nodata of [null, 0, -32767, NaN]) {
    assert.ok(Object.is(validateCopernicusImage(imageMock({ nodata }), alpineAddress).nodata, nodata));
  }
});

function decoded(overrides = {}) {
  return {
    raster: new Float32Array([10, 30, 50, 110]), window: [0, 0, 2, 2],
    origin: [9, 47], resolution: [0.25, -0.125], sourceWidth: 2, sourceHeight: 2,
    ...overrides,
  };
}

test('exact point samples have no half-cell shift and preserve all four corners', () => {
  for (const [lat, lon, expected] of [
    [47, 9, 10], [47, 9.25, 30], [46.875, 9, 50], [46.875, 9.25, 110],
  ]) assert.equal(sampleCopernicusWindow(decoded(), lat, lon), expected);
});

test('independent 2x2 bilinear oracle uses unequal weights and non-square posting', () => {
  // x=1/4, y=3/4 gives weights 3/16, 1/16, 9/16, 3/16.
  assert.equal(sampleCopernicusWindow(decoded(), 46.90625, 9.0625), 52.5);
  assert.equal(sampleCopernicusWindow(decoded(), 46.9375, 9.125), 50);
});

test('real 2400x3600 posting locates exact points without a half-cell offset', () => {
  const patch = decoded({
    origin: [37, 56], resolution: [1 / 2400, -1 / 3600],
    sourceWidth: 2400, sourceHeight: 3600, window: [120, 180, 122, 182],
  });
  assert.equal(sampleCopernicusWindow(patch, 56 - 180 / 3600, 37 + 120 / 2400), 10);
  assert.equal(sampleCopernicusWindow(patch, 56 - 181 / 3600, 37 + 121 / 2400), 110);
});

for (const [name, lat, lon] of [
  ['west', 47, 8.99999], ['north', 47.00001, 9],
  ['east', 47, 9.25001], ['south', 46.87499, 9],
  ['removed eastern interval', 47, 9.375], ['removed southern interval', 46.8125, 9],
]) {
  test(`true source ${name} edge returns null instead of clamping`, () => {
    assert.equal(sampleCopernicusWindow(decoded(), lat, lon), null);
  });
}

test('missing decoded halo throws even when the source has the neighbor', () => {
  const patch = decoded({ raster: new Float32Array([10]), window: [0, 0, 1, 1] });
  assert.equal(sampleCopernicusWindow(patch, 47, 9), 10);
  assert.throws(() => sampleCopernicusWindow(patch, 47, 9.125), /halo unavailable/);
  assert.throws(() => sampleCopernicusWindow(patch, 46.9375, 9), /halo unavailable/);
});

test('valid sea-level zero is preserved, not treated as missing', () => {
  assert.equal(sampleCopernicusWindow(decoded({ raster: new Float32Array(4) }), 46.9375, 9.125), 0);
});

test('numeric nodata returns null, including explicitly declared zero', () => {
  const raster = new Float32Array([10, -32767, 50, 110]);
  assert.equal(sampleCopernicusWindow(decoded({ raster, nodata: -32767 }), 46.9375, 9.125), null);
  assert.equal(sampleCopernicusWindow(decoded({ raster, nodata: -32767 }), 47, 9), 10);
  assert.equal(sampleCopernicusWindow(decoded({ raster: new Float32Array(4), nodata: 0 }), 47, 9), null);
});

test('NaN nodata returns null; undeclared NaN elevation throws', () => {
  const raster = new Float32Array([10, NaN, 50, 110]);
  assert.equal(sampleCopernicusWindow(decoded({ raster, nodata: NaN }), 46.9375, 9.125), null);
  assert.throws(() => sampleCopernicusWindow(decoded({ raster, nodata: null }), 46.9375, 9.125), /elevation invalid/);
  assert.equal(sampleCopernicusWindow(decoded({ raster }), 47, 9), 10);
});

test('invalid elevations throw while inclusive physical limits remain valid', () => {
  for (const value of [Infinity, -Infinity, NaN, -12001, 10001]) {
    assert.throws(() => sampleCopernicusWindow(decoded({ raster: new Float32Array([value, 30, 50, 110]) }), 47, 9), /elevation invalid/);
  }
  for (const value of [-12000, 10000]) {
    assert.equal(sampleCopernicusWindow(decoded({ raster: new Float32Array([value, 30, 50, 110]) }), 47, 9), value);
  }
});

test('sampling rejects invalid coordinate types and non-finite values', () => {
  for (const value of [NaN, Infinity, -Infinity, null, undefined, '47', {}, 1n]) {
    assert.throws(() => sampleCopernicusWindow(decoded(), value, 9), TypeError);
    assert.throws(() => sampleCopernicusWindow(decoded(), 47, value), TypeError);
  }
});

test('sampling rejects malformed decoded windows, raster types and posting', () => {
  for (const overrides of [
    { raster: [10, 30, 50, 110] }, { raster: new Float64Array(4) },
    { raster: new Int32Array(4) }, { raster: new Float32Array(3) },
    { window: null }, { window: [0, 0, 2] }, { window: [0, 0, 1.5, 2] },
    { window: [-1, 0, 1, 2] }, { window: [0, 0, 3, 2] },
    { window: [0, 0, 2, 3] }, { window: [1, 0, 1, 2] },
    { sourceWidth: 2.5 }, { sourceHeight: '2' },
    { origin: [NaN, 47] }, { origin: [9, Infinity] }, { origin: null },
    { resolution: [0, -0.125] }, { resolution: [-0.25, -0.125] },
    { resolution: [0.25, 0.125] }, { resolution: [NaN, -0.125] },
    { resolution: [0.25, -Infinity] }, { resolution: null },
  ]) assert.throws(() => sampleCopernicusWindow(decoded(overrides), 47, 9), /decoded window/);
});

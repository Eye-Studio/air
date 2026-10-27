import test from 'node:test';
import assert from 'node:assert/strict';
import { selectImageryProvider } from '../engine/world/imagery-provider-policy.mjs';

const select = (latitude = 46.8, longitude = 8.2, metresPerPixel = 1) =>
  selectImageryProvider({ latitude, longitude, metresPerPixel });

test('provider descriptors preserve source metadata, same-origin roots and zoom limits', () => {
  const swiss = select();
  const world = select(0, 0);
  assert.equal(swiss.id, 'swissimage-v1');
  assert.equal(world.id, 'worldcover-annual-v2');
  for (const [provider, min, max, resolution] of [[swiss, 12, 18, 0.1], [world, 8, 14, 10]]) {
    assert.equal(provider.baseUrl, `/world-data/imagery-detail/${provider.id}`);
    assert.equal(provider.minZoom, min);
    assert.equal(provider.maxZoom, max);
    assert.equal(provider.sourceResolutionMeters, resolution);
    assert.ok(provider.label);
    assert.ok(provider.attribution);
    assert.equal(Object.hasOwn(provider, 'outputResolutionMeters'), false);
  }
  assert.deepEqual(swiss.acquisitionResolutionMeters, [0.1, 0.25]);
  assert.match(swiss.coverage, /candidate only/);
  assert.equal(Object.hasOwn(swiss, 'latitudeCoverage'), false);
  assert.deepEqual(world.latitudeCoverage, [-60, 83]);
});

test('regional candidate bbox includes edges but not neighboring positions', () => {
  for (const lat of [45.7, 47.9]) for (const lon of [5.8, 10.6]) {
    assert.equal(select(lat, lon).id, 'swissimage-v1');
  }
  for (const [lat, lon] of [[45.7 - 1e-10, 8], [47.9 + 1e-10, 8],
    [46, 5.8 - 1e-10], [46, 10.6 + 1e-10], [0, 8], [46, 120]]) {
    assert.equal(select(lat, lon).id, 'worldcover-annual-v2');
  }
});

test('regional preference requires strictly less than eight metres per pixel', () => {
  for (const footprint of [Number.MIN_VALUE, 0.1, 7.999999999]) {
    assert.equal(select(46, 8, footprint).id, 'swissimage-v1');
  }
  for (const footprint of [8, 8.000000001, Number.MAX_VALUE]) {
    assert.equal(select(46, 8, footprint).id, 'worldcover-annual-v2');
  }
});

test('longitude wraps before shifting, including tiny and huge finite values', () => {
  for (const lon of [8, 368, -352, 360 * 1e12 + 8, -360 * 1e12 + 8]) {
    assert.strictEqual(select(46, lon), select(46, 8));
  }
  for (const lon of [Number.MIN_VALUE, 1e-15, -1e-15, Number.MAX_VALUE, -Number.MAX_VALUE]) {
    assert.strictEqual(select(46, lon), select(46, lon % 360));
    assert.equal(select(46, lon).id, 'worldcover-annual-v2');
  }
  for (const lon of [-540, -180, 180, 540]) {
    assert.strictEqual(select(46, lon), select(46, -180));
  }
});

test('actual WorldCover latitude range excludes northern edge and poles', () => {
  for (const lat of [-60, 0, 83 - 1e-10]) assert.equal(select(lat, 0).id, 'worldcover-annual-v2');
  for (const lat of [-90, -60 - 1e-10, 83, 90]) assert.equal(select(lat, 0), null);
});

test('invalid numeric types and nonfinite values fail explicitly', () => {
  for (const field of ['latitude', 'longitude', 'metresPerPixel']) {
    for (const value of [NaN, Infinity, -Infinity, '1', null, undefined, true, 1n, {}]) {
      assert.throws(() => selectImageryProvider({ latitude: 46, longitude: 8,
        metresPerPixel: 1, [field]: value }), TypeError);
    }
  }
  assert.throws(() => selectImageryProvider(), TypeError);
  for (const lat of [-91, 91]) assert.throws(() => select(lat), RangeError);
  for (const footprint of [0, -0, -1]) assert.throws(() => select(46, 8, footprint), RangeError);
});

test('descriptors and all nested metadata are immutable across calls', () => {
  function verifyFrozen(value) {
    assert.ok(Object.isFrozen(value));
    for (const child of Object.values(value)) {
      if (child && typeof child === 'object') verifyFrozen(child);
    }
  }
  for (const provider of [select(), select(0, 0)]) {
    verifyFrozen(provider);
    assert.throws(() => { provider.sourceResolutionMeters = 0.01; }, TypeError);
  }
  assert.throws(() => { select().candidateBounds.lonMin = -180; }, TypeError);
  assert.throws(() => { select().acquisitionResolutionMeters.push(0.01); }, TypeError);
  assert.throws(() => { select(0, 0).latitudeCoverage[0] = -90; }, TypeError);
  assert.strictEqual(select(), select());
  assert.equal(select(46, -120).sourceResolutionMeters, 10);
});

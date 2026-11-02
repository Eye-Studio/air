import test from 'node:test';
import assert from 'node:assert/strict';
import { createPointPolynomialFixture } from './helpers/point-polynomial-source.mjs';
import { preparePolynomialReliefSource } from '../engine/terrain/polynomial-relief-source.mjs';

const whole = { west: 179.89, east: 180.07, south: 39.83, north: 40.01 };
const outside = { west: 170, east: 170.01, south: 30, north: 30.01 };
const prepare = (fixture, options = {}) => preparePolynomialReliefSource({
  snapshot: fixture.snapshot, generation: 'height-range:7', ...options,
});

function verifyRange(source, relief, rectangle) {
  const range = source.queryHeightRange(rectangle), old = source.partition(rectangle);
  assert.equal(range.generation, source.generation);
  assert.deepEqual(range.rectangle, rectangle);
  assert.equal(range.fragments, old.fragments.length);
  assert.equal(range.gpuAdmitted, false);
  assert.equal(range.arithmeticCertified, false);
  assert.ok(Number.isFinite(range.minimumHeight) && Number.isFinite(range.maximumHeight));
  assert.ok(range.minimumHeight <= range.maximumHeight);
  let minimum = Infinity, maximum = -Infinity, oldMinimum = Infinity, oldMaximum = -Infinity;
  let checks = 0;
  for (const fragment of old.fragments) {
    const coefficients = fragment.patch.coefficients;
    const low = Math.min(...coefficients), high = Math.max(...coefficients);
    const reserve = Math.max(8192, 256 * coefficients.length) * Number.EPSILON
      * Math.max(1, Math.abs(low), Math.abs(high));
    const numeric = fragment.interpolation.sourceNumeric.allowanceMeters;
    minimum = Math.min(minimum, (low - reserve) - numeric);
    maximum = Math.max(maximum, (high + reserve) + numeric);
    oldMinimum = Math.min(oldMinimum, fragment.interpolation.minimumHeight);
    oldMaximum = Math.max(oldMaximum, fragment.interpolation.maximumHeight);
    const r = fragment.rectangle;
    for (let y = 0; y <= 12; y++) for (let x = 0; x <= 12; x++) {
      const lat = r.north + (r.south - r.north) * y / 12;
      const lon = r.west + (r.east - r.west) * x / 12;
      // Use the canonical restored field, not polynomial evaluation as the oracle.
      const height = relief.sampleHeight(lat, lon);
      assert.ok(Number.isFinite(height) && height >= range.minimumHeight && height <= range.maximumHeight,
        `${lat}/${lon}: ${height} outside [${range.minimumHeight}, ${range.maximumHeight}]`);
      checks++;
    }
  }
  assert.equal(range.minimumHeight, minimum);
  assert.equal(range.maximumHeight, maximum);
  assert.ok(range.minimumHeight <= oldMinimum, `new lower ${range.minimumHeight} > old ${oldMinimum}`);
  assert.ok(range.maximumHeight >= oldMaximum, `new upper ${range.maximumHeight} < old ${oldMaximum}`);
  // Both paths use the same raw hull; their heuristic arithmetic reserves differ.
  // The range-only reserve can be slightly wider, not an identical-interval API.
  const marginTolerance = 1e-8 * Math.max(1, Math.abs(minimum), Math.abs(maximum));
  assert.ok(Math.abs(minimum - oldMinimum) < marginTolerance);
  assert.ok(Math.abs(maximum - oldMaximum) < marginTolerance);
  assert.ok(checks >= 169);
  return range;
}

test('height ranges enclose dense canonical samples in both dateline representations', () => {
  const fixture = createPointPolynomialFixture(), source = prepare(fixture);
  const positive = verifyRange(source, fixture.relief, whole);
  const negative = verifyRange(source, fixture.relief,
    { ...whole, west: whole.west - 360, east: whole.east - 360 });
  assert.equal(positive.fragments, negative.fragments);
  assert.ok(Math.abs(positive.minimumHeight - negative.minimumHeight) < 1e-7);
  assert.ok(Math.abs(positive.maximumHeight - negative.maximumHeight) < 1e-7);
});

test('fractional and integer fades, point interior, boundaries and outside use canonical bounds', () => {
  for (const blendCells of [2, 2.5]) {
    const fixture = createPointPolynomialFixture({ blendCells }), source = prepare(fixture);
    for (const rectangle of [
      { west: 179.905, east: 179.955, south: 39.945, north: 39.995 },
      { west: 179.995, east: 180.055, south: 39.845, north: 39.905 },
      { west: 179.96, east: 180, south: 39.90, north: 39.94 },
      { west: 179.89, east: 179.92, south: 39.98, north: 40.01 },
      { west: 180.04, east: 180.07, south: 39.83, north: 39.86 },
      outside,
    ]) verifyRange(source, fixture.relief, rectangle);
  }
});

test('global-only source uses the same range contract without point support', () => {
  const fixture = createPointPolynomialFixture();
  const snapshot = { ...fixture.snapshot, source: fixture.snapshot.source.parent };
  const source = prepare(fixture, { snapshot, generation: 'global-height-range' });
  assert.equal(source.pointCount, 0);
  for (const rectangle of [outside, { west: 179, east: 181, south: -1, north: 1 }])
    verifyRange(source, source, rectangle);
});

test('range strictly contains old partition extrema without epsilon for point, fade and global domains', () => {
  for (const heightScale of [0, .001, 1, -1]) for (const blendCells of [2, 2.5]) {
    const fixture = createPointPolynomialFixture({ heightScale, blendCells });
    const point = prepare(fixture);
    const global = prepare(fixture, { snapshot: { ...fixture.snapshot, source: fixture.snapshot.source.parent } });
    const cases = [
      [point, { west: 179.965, east: 179.995, south: 39.905, north: 39.935 }],
      [point, { west: 179.905, east: 179.955, south: 39.945, north: 39.995 }],
      [point, { west: 179.995, east: 180.055, south: 39.845, north: 39.905 }],
      [point, whole],
      [point, { ...whole, west: whole.west - 360, east: whole.east - 360 }],
      [point, outside],
      [global, outside],
      [global, { west: 179, east: 181, south: -1, north: 1 }],
    ];
    for (const [source, rectangle] of cases) {
      const range = source.queryHeightRange(rectangle), old = source.partition(rectangle);
      const low = Math.min(...old.fragments.map(f => f.interpolation.minimumHeight));
      const high = Math.max(...old.fragments.map(f => f.interpolation.maximumHeight));
      const context = JSON.stringify({ heightScale, blendCells, rectangle, pointCount: source.pointCount });
      // No tolerance: a single inward ULP violates the old-enclosure contract.
      assert.ok(range.minimumHeight <= low, `${context}: lower ${range.minimumHeight} > ${low}`);
      assert.ok(range.maximumHeight >= high, `${context}: upper ${range.maximumHeight} < ${high}`);
      assert.equal(range.fragments, old.fragments.length);
    }
  }
});

test('query results own frozen rectangles and leave source, snapshot and arguments untouched', () => {
  const fixture = createPointPolynomialFixture(), saved = structuredClone(fixture.snapshot);
  const source = prepare(fixture), rectangle = { ...whole }, original = { ...rectangle };
  const first = source.queryHeightRange(rectangle);
  assert.deepEqual(fixture.snapshot, saved);
  assert.deepEqual(rectangle, original);
  assert.ok(Object.isFrozen(source) && Object.isFrozen(first) && Object.isFrozen(first.rectangle));
  assert.notEqual(first.rectangle, rectangle);
  assert.throws(() => { first.minimumHeight = 0; }, TypeError);
  assert.throws(() => { first.rectangle.west = 0; }, TypeError);
  rectangle.west = 0;
  assert.deepEqual(first.rectangle, whole);
  assert.deepEqual(source.queryHeightRange(whole), first);
  assert.notEqual(source.queryHeightRange(whole).rectangle, first.rectangle);
});

test('prepared range source owns point and parent snapshot bytes and metadata', () => {
  const fixture = createPointPolynomialFixture(), source = prepare(fixture);
  const before = source.queryHeightRange(whole), sample = source.sampleHeight(39.9, 179.99);
  fixture.snapshot.source.field.bytes.fill(0);
  fixture.snapshot.source.parent.bytes.fill(0);
  fixture.snapshot.source.field.metadata.origin[0] = 0;
  fixture.snapshot.source.field.metadata.step[0] = 1;
  fixture.snapshot.radius = 1;
  assert.deepEqual(source.queryHeightRange(whole), before);
  assert.equal(source.sampleHeight(39.9, 179.99), sample);
});

test('fragment and knot budget failures reject fully and do not poison later queries', () => {
  const fixture = createPointPolynomialFixture();
  for (const options of [{ maxFragments: 1 }, { maxKnots: 4 }]) {
    const source = prepare(fixture, options), before = source.queryHeightRange(outside);
    assert.throws(() => source.queryHeightRange(whole), /budget/);
    assert.deepEqual(source.queryHeightRange(outside), before);
  }
  const source = prepare(fixture), count = source.partition(whole).fragments.length;
  assert.ok(count > 1);
  assert.equal(prepare(fixture, { maxFragments: count }).queryHeightRange(whole).fragments, count);
  assert.throws(() => prepare(fixture, { maxFragments: count - 1 }).queryHeightRange(whole), /fragment budget/);
});

test('malformed queries reject without invoking accessors or altering a valid result', () => {
  const source = prepare(createPointPolynomialFixture()), before = source.queryHeightRange(outside);
  for (const input of [undefined, null, {}, Object.create(outside),
    ...[{ east: 170 }, { east: 176 }, { west: -541 }, { east: 541 },
      { south: -86 }, { north: 86 }, { north: 30 }, { west: NaN },
      { north: Infinity }, { east: '170.01' }].map(change => ({ ...outside, ...change }))])
    assert.throws(() => source.queryHeightRange(input));
  let reads = 0;
  assert.throws(() => source.queryHeightRange({ ...outside, get west() { reads++; return 170; } }), /own data/);
  assert.equal(reads, 0);
  assert.deepEqual(source.queryHeightRange(outside), before);
});

test('invalid source generations and work limits cannot create a range provider', () => {
  const fixture = createPointPolynomialFixture();
  for (const generation of ['', ' ', null, 1, 'a\nb', 'x'.repeat(1025)])
    assert.throws(() => prepare(fixture, { generation }), /generation/);
  for (const options of [{ maxFragments: 0 }, { maxFragments: 65537 }, { maxFragments: 1.5 },
    { maxKnots: 3 }, { maxKnots: 8193 }, { maxKnots: Infinity }])
    assert.throws(() => prepare(fixture, options), /budgets/);
});

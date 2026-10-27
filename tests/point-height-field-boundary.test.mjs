import test from 'node:test';
import assert from 'node:assert/strict';
import { createPointHeightField, pointFieldFrameCoordinate } from '../engine/terrain/point-height-field.mjs';

const RAD = Math.PI / 180;
const wrap = value => ((value + 180) % 360 + 360) % 360 - 180;
const close = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected} (+/-${tolerance})`);

function fixture({ width = 7, height = 5, origin = [179.9994, 60],
  step = [1 / 2400, -1 / 7200], value = (x, y) => x * y + 7 * x - 3 * y } = {}) {
  // Deliberately use an unaligned, bounded view into a larger allocation.
  const backing = new Uint8Array(width * height * 4 + 9).fill(0xa5);
  const bytes = backing.subarray(3, backing.length - 6);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    view.setFloat32(4 * (y * width + x), value(x, y), true);
  }
  const metadata = { width, height, origin, step, grid: 'PixelIsPoint',
    dataType: 'float32-le', horizontalCrs: 4326, verticalCrs: 3855, units: 'metres' };
  return { bytes, metadata, field: createPointHeightField(bytes, metadata, { blendCells: 1 }) };
}

function at(field, metadata, x, y) {
  return field.sample(metadata.origin[1] + y * metadata.step[1],
    metadata.origin[0] + x * metadata.step[0]);
}

test('unaligned owned samples preserve little-endian values, extrema and directional gradients', () => {
  const { field, bytes } = fixture();
  const expected = Array.from({ length: 35 }, (_, i) => (i % 7) * Math.floor(i / 7)
    + 7 * (i % 7) - 3 * Math.floor(i / 7));
  assert.deepEqual(Array.from(field.copySamples()), expected);
  assert.equal(field.minimum, -12);
  assert.equal(field.maximum, 54);
  assert.deepEqual(field.maximumNeighborDelta, [11, 3]);
  bytes.fill(0);
  field.copySamples().fill(NaN);
  assert.deepEqual(Array.from(field.copySamples()), expected);
  assert.ok(Object.isFrozen(field) && Object.isFrozen(field.center) && Object.isFrozen(field.step));
});

test('non-square postings interpolate a mixed bilinear surface and exact last row/column', () => {
  const { field, metadata } = fixture();
  for (const [x, y] of [[0, 0], [6, 4], [6, 1.75], [2.25, 4], [1.125, 2.625]]) {
    const sample = at(field, metadata, x, y);
    close(sample.height, x * y + 7 * x - 3 * y);
    close(sample.weight, x === 0 || x === 6 || y === 0 || y === 4 ? 0 : 1);
    assert.ok(Object.isFrozen(sample));
  }
  for (const [x, y] of [[-1e-5, 2], [6 + 1e-5, 2], [3, -1e-5], [3, 4 + 1e-5]]) {
    assert.equal(at(field, metadata, x, y), null);
  }
});

test('adjacent dateline windows share edge heights and fade to the same parent', () => {
  const west = fixture();
  const east = fixture({ origin: [wrap(west.metadata.origin[0] + 6 * west.metadata.step[0]), 60],
    value: (x, y) => (x + 6) * y + 7 * (x + 6) - 3 * y });
  for (const y of [0, 0.25, 1.5, 3.75, 4]) {
    const a = at(west.field, west.metadata, 6, y);
    const b = at(east.field, east.metadata, 0, y);
    close(a.height, b.height);
    assert.equal(a.weight, 0);
    assert.equal(b.weight, 0);
    for (const sample of [a, b]) assert.equal(123 + sample.weight * (sample.height - 123), 123);
  }
  close(at(west.field, west.metadata, 5.5, 2).weight, 0.5);
  close(at(east.field, east.metadata, 0.5, 2).weight, 0.5);
});

test('metadata mutation cannot change published sampling or frame semantics', () => {
  const { field, metadata } = fixture();
  const latitude = field.center[1], longitude = field.center[0] + field.step[0];
  const before = field.sample(latitude, longitude);
  const args = { radius: 6371000, bodyCenter: [0, 0, 0], renderOrigin: [0, 0, 0] };
  const frame = field.frame(args);
  metadata.origin.fill(0);
  metadata.step[0] *= 2;
  metadata.step[1] *= 3;
  assert.deepEqual({ frame: field.frame(args), sample: field.sample(latitude, longitude) },
    { frame, sample: before }, 'published frame and sampler must own descriptor postings');
});

for (const [name, origin] of [['longitude', [, 60]], ['latitude', [0, ,]]]) {
  test(`sparse origin ${name} is rejected before publication`, () => {
    const { bytes, metadata } = fixture();
    assert.throws(() => createPointHeightField(bytes, { ...metadata, origin }, { blendCells: 1 }), RangeError);
  });
}

for (const [name, blendCells] of [['string', '1'], ['boolean', true],
  ['array', [1]], ['object', { valueOf: () => 1 }]]) {
  test(`blendCells rejects coercible ${name} descriptors`, () => {
    const { bytes, metadata } = fixture();
    assert.throws(() => createPointHeightField(bytes, metadata, { blendCells }),
      { name: 'RangeError' }, `must reject ${typeof blendCells}`);
  });
}

test('invalid elevations, geometry, coordinates and buffer extents fail explicitly', () => {
  const { bytes, metadata, field } = fixture();
  for (const value of [NaN, Infinity, -Infinity, -12000.001, 10000.001]) {
    const changed = bytes.slice();
    new DataView(changed.buffer).setFloat32(changed.byteLength - 4, value, true);
    assert.throws(() => createPointHeightField(changed, metadata, { blendCells: 1 }), /elevation/);
  }
  for (const value of [-12000, 10000]) assert.equal(fixture({ value: () => value }).field.minimum, value);
  for (const patch of [{ step: [0, -1] }, { step: [1, 0] }, { step: [-1, -1] },
    { step: [1, 1] }, { step: [1, -0.001] }, { origin: [0, -85] },
    { origin: [181, 0] }, { origin: [0, Infinity] }, { width: 7.5 }, { height: 2 }]) {
    assert.throws(() => createPointHeightField(bytes, { ...metadata, ...patch }, { blendCells: 1 }));
  }
  assert.throws(() => createPointHeightField(bytes.subarray(4), metadata, { blendCells: 1 }));
  for (const [lat, lon] of [[NaN, 0], [0, Infinity], [90.001, 0], [-90.001, 0]]) {
    assert.throws(() => field.sample(lat, lon), /coordinate/);
  }
});

function spherical(latitude, longitude, radius) {
  const phi = latitude * RAD, lambda = longitude * RAD;
  return [radius * Math.cos(phi) * Math.sin(lambda), radius * Math.sin(phi),
    radius * Math.cos(phi) * Math.cos(lambda)];
}

for (const latitude of [-84.99, 0, 84.99]) {
  test(`spherical frame at ${latitude}: rectangular grid, altitude, dateline and render rebasing`, () => {
    const radius = 6371000;
    const { field } = fixture({ width: 13, height: 5, origin: [179.999, latitude],
      step: [1 / 1200, -1 / 7200] });
    const anchor = spherical(field.center[1], field.center[0], radius);
    for (const center of [[0, 0, 0], [149597870700, -3e10, 7e10]]) {
      for (const shift of [[0, 0, 0], [812, -260, 411]]) {
        const origin = center.map((v, i) => v + anchor[i] + shift[i]);
        const frame = field.frame({ radius, bodyCenter: center, renderOrigin: origin });
        const snapshot = frame.slice();
        for (const [x, y] of [[0, 0], [12, 4], [1.125, 3.75], [9.875, 0.25]]) {
          const lat = field.center[1] + (y - 2) * field.step[1];
          const lon = field.center[0] + (x - 6) * field.step[0];
          for (const altitude of [-11000, 0, 10000]) {
            const position = spherical(lat, lon, radius + altitude)
              .map((v, i) => Math.fround((center[i] - origin[i]) + v));
            const actual = pointFieldFrameCoordinate(frame, position);
            assert.ok(actual);
            close(actual[0], x, 0.002);
            close(actual[1], y, 0.002);
          }
        }
        assert.deepEqual(frame, snapshot, 'queries must not mutate the frame');
      }
    }
  });
}

test('frame rejects invalid inputs and excludes the opposite hemisphere', () => {
  const { field } = fixture({ origin: [-0.00125, 2 / 7200] });
  const args = { radius: 6371000, bodyCenter: [0, 0, 0], renderOrigin: [0, 0, 0] };
  for (const patch of [{ radius: 12000 }, { radius: Infinity }, { bodyCenter: [0, NaN, 0] },
    { renderOrigin: [0, 0] }, { renderOrigin: [1e100, 0, 0] }]) {
    assert.throws(() => field.frame({ ...args, ...patch }), RangeError);
  }
  const frame = field.frame(args);
  assert.equal(pointFieldFrameCoordinate(frame, [0, 0, -args.radius]), null);
  const poisoned = frame.slice();
  poisoned[29] = 0;
  assert.throws(() => pointFieldFrameCoordinate(poisoned, [0, 0, 0]), TypeError);
  assert.throws(() => pointFieldFrameCoordinate(frame, [0, Infinity, 0]), TypeError);
  const another = field.frame(args);
  another.fill(0);
  assert.equal(frame[28], 1, 'returned frames have independent storage');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeGlobalRelief, encodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { GLOBAL_RELIEF_CONTRACT as contract } from '../engine/terrain/global-relief-contract.mjs';

// The pre-cache formula deliberately rescans the fixture for every radius.
function oldPacket(width, height, samples, radius) {
  const values = Float32Array.from(samples);
  let northPole = 0, southPole = 0;
  for (let x = 0; x < width; x++) {
    northPole += values[x] / width;
    southPole += values[(height - 1) * width + x] / width;
  }
  let minimum = Infinity, maximum = -Infinity, northDerivative = 0, eastDerivative = 0;
  const dAngle = Math.PI / height;
  for (let y = 0; y < height; y++) {
    let rowEast = 0, rowNorth = 0;
    for (let x = 0; x < width; x++) {
      const value = values[y * width + x];
      minimum = Math.min(minimum, value);
      maximum = Math.max(maximum, value);
      rowEast = Math.max(rowEast, Math.abs(value - values[y * width + (x + 1) % width]));
      if (y + 1 < height) rowNorth = Math.max(rowNorth, Math.abs(value - values[(y + 1) * width + x]));
      if (y === 0) northDerivative = Math.max(northDerivative, 2 * Math.abs(value - northPole) / dAngle);
      if (y === height - 1) northDerivative = Math.max(northDerivative, 2 * Math.abs(value - southPole) / dAngle);
    }
    northDerivative = Math.max(northDerivative, rowNorth / dAngle);
    const edge = Math.max(0.5, Math.min(y - 0.5, height - y - 1.5));
    eastDerivative = Math.max(eastDerivative, rowEast / (dAngle * Math.sin(edge * dAngle)));
  }
  const innerRadius = radius + minimum;
  const lipschitz = Math.sqrt(1 + (northDerivative ** 2 + eastDerivative ** 2) / innerRadius ** 2) * 1.0001;
  const result = new Float32Array(contract.HEADER_FLOATS + values.length);
  result.set([contract.VERSION, 1, width, height, minimum, maximum, lipschitz, northPole, southPole]);
  result.set(values, contract.HEADER_FLOATS);
  return result;
}

function fixture(height, seed = 1) {
  const width = height * 2;
  const values = Float32Array.from({ length: width * height }, (_, i) =>
    (((i * 7919 + seed * 104729) % 22001) - 12000) / 1.03125);
  values[0] = -12000;
  values[width - 1] = 10000;
  values[values.length - width] = -0;
  values[values.length - 1] = 9999.875;
  return { width, height, values };
}

function decode({ width, height, values }) {
  return decodeGlobalRelief(encodeGlobalRelief(width, height, values));
}

function assertPacket(actual, expected, message) {
  assert.ok(actual instanceof Float32Array);
  assert.equal(actual.length, expected.length);
  assert.deepEqual(
    new Uint32Array(actual.buffer, actual.byteOffset, actual.length),
    new Uint32Array(expected.buffer, expected.byteOffset, expected.length),
    message,
  );
}

const radii = [100000, 6371000, 1737400.125, 100000.001, 1e9, 6371000, 100000];

for (const height of [2, 3, 8, 17]) {
  test(`cached ${height * 2}x${height} packets match the old formula bit for bit at varying radii`, () => {
    const grid = fixture(height, height);
    const field = decode(grid);
    const packets = [];
    for (const radius of radii) {
      const packet = field.gpuPacket(radius);
      assertPacket(packet, oldPacket(grid.width, grid.height, grid.values, radius), `radius ${radius}`);
      for (const previous of packets) {
        assert.notEqual(packet, previous);
        assert.notEqual(packet.buffer, previous.buffer);
      }
      packets.push(packet);
    }
    assert.notEqual(packets[0][contract.LIPSCHITZ_WORD], packets[1][contract.LIPSCHITZ_WORD]);
  });
}

test('invalid radii reject both before preparation and after warming without poisoning valid packets', () => {
  const grid = fixture(5);
  const field = decode(grid);
  const invalid = [undefined, null, '6371000', NaN, Infinity, -Infinity, -1, 0, 99999.999];
  for (const warm of [false, true]) {
    if (warm) field.gpuPacket(6371000);
    for (const radius of invalid) {
      assert.throws(() => field.gpuPacket(radius), { name: 'RangeError', message: 'global relief body radius' });
    }
  }
  assertPacket(field.gpuPacket(100000), oldPacket(grid.width, grid.height, grid.values, 100000));
});

test('input bytes and returned packets cannot mutate cold or warm field data', () => {
  const grid = fixture(7);
  const bytes = encodeGlobalRelief(grid.width, grid.height, grid.values);
  const field = decodeGlobalRelief(bytes);
  bytes.fill(255);
  const first = field.gpuPacket(100000);
  assertPacket(first, oldPacket(grid.width, grid.height, grid.values, 100000));
  new Uint32Array(first.buffer).fill(0x7fc00000);
  bytes.fill(0);
  for (const radius of radii) {
    const next = field.gpuPacket(radius);
    assertPacket(next, oldPacket(grid.width, grid.height, grid.values, radius));
    next.fill(-9999);
  }
});

test('interleaved decoded fields keep independent cached bounds and packet storage', () => {
  const grids = [fixture(6, 1), fixture(6, 19), fixture(9, 3)];
  const fields = grids.map(decode);
  const snapshots = [];
  for (const radius of radii) {
    for (const i of [1, 0, 2, 0, 1]) {
      const grid = grids[i];
      const packet = fields[i].gpuPacket(radius);
      const expected = oldPacket(grid.width, grid.height, grid.values, radius);
      assertPacket(packet, expected, `field ${i}, radius ${radius}`);
      snapshots.push({ packet, expected });
    }
  }
  for (const { packet, expected } of snapshots) assertPacket(packet, expected);
  snapshots[0].packet.fill(NaN);
  for (let i = 0; i < fields.length; i++) {
    const grid = grids[i];
    assertPacket(fields[i].gpuPacket(100000), oldPacket(grid.width, grid.height, grid.values, 100000));
  }
});

test('angular row preparation is lazy and runs once per decoded field, not per radius', () => {
  const grid = fixture(11);
  const originalSin = Math.sin;
  let calls = 0;
  Math.sin = angle => { calls++; return originalSin(angle); };
  try {
    const first = decode(grid);
    const second = decode(grid);
    assert.equal(calls, 0, 'decode must not prepare angular bounds');
    assert.throws(() => first.gpuPacket(NaN), RangeError);
    assert.equal(calls, 0, 'invalid cold radius must not prepare bounds');
    first.gpuPacket(100000);
    assert.equal(calls, grid.height, 'first valid packet scans angular rows');
    for (const radius of radii) first.gpuPacket(radius);
    assert.throws(() => first.gpuPacket(Infinity), RangeError);
    assert.equal(calls, grid.height, 'warm packets must not repeat angular row work');
    second.gpuPacket(6371000);
    assert.equal(calls, grid.height * 2, 'another decoded field owns its own preparation');
    second.gpuPacket(100000);
    assert.equal(calls, grid.height * 2);
  } finally {
    Math.sin = originalSin;
  }
});

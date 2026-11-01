import test from 'node:test';
import assert from 'node:assert/strict';
import { cubeSphereCellGeographicBounds as bounds } from '../engine/geometry/cube-sphere-geographic.mjs';

const faces = ['px', 'nx', 'py', 'ny', 'pz', 'nz'];
// Independent mappings keep the containment oracle separate from cubePoint.
const point = (face, u, v) => ({
  px: [1, v, -u], nx: [-1, v, u], py: [u, 1, -v],
  ny: [u, -1, v], pz: [u, v, 1], nz: [-u, v, -1],
})[face];
const root = face => ({ face, level: 0, x: 0, y: 0 });

function checkCell(cell, divisions = 12) {
  const b = bounds(cell), count = 2 ** cell.level;
  assert.ok(Object.isFrozen(b));
  assert.deepEqual(Object.keys(b), ['south', 'north', 'west', 'east']);
  assert.ok(Object.values(b).every(Number.isFinite));
  assert.ok(b.south >= -90 && b.north <= 90 && b.south <= b.north);
  assert.ok(b.west >= -180 && b.west < 180 && b.east >= b.west && b.east <= b.west + 360);
  for (let i = 0; i <= divisions; i++) for (let j = 0; j <= divisions; j++) {
    const u = 2 * (cell.x + i / divisions) / count - 1;
    const v = 2 * (cell.y + j / divisions) / count - 1;
    const [x, y, z] = point(cell.face, u, v);
    const latitude = Math.atan2(y, Math.hypot(x, z)) * 180 / Math.PI;
    const label = JSON.stringify({ cell, i, j, b, latitude });
    assert.ok(latitude >= b.south && latitude <= b.north, label);
    if (x === 0 && z === 0) {
      assert.equal(b.west, -180); assert.equal(b.east, 180);
    } else {
      const longitude = Math.atan2(x, z) * 180 / Math.PI;
      assert.ok([-360, 0, 360].some(turn => longitude + turn >= b.west && longitude + turn <= b.east), label);
    }
  }
  return b;
}

test('all six roots include interior/edge extrema, not only corners', () => {
  for (const face of faces) checkCell(root(face), 32);
  const side = bounds(root('pz'));
  assert.ok(side.north >= 45 && side.south <= -45);
  assert.ok(side.north < 45 + 2e-12 && side.south > -45 - 2e-12);
  for (const face of ['py', 'ny']) {
    const b = bounds(root(face));
    assert.equal(face === 'py' ? b.north : b.south, face === 'py' ? 90 : -90);
    assert.equal(b.west, -180); assert.equal(b.east, 180);
  }
});

test('exhaustive shallow cells sample complete interiors and shared seams', () => {
  for (let level = 1; level <= 3; level++) for (const face of faces) {
    for (let x = 0; x < 2 ** level; x++) for (let y = 0; y < 2 ** level; y++) {
      checkCell({ face, level, x, y }, 8);
    }
  }
});

test('every level through 30 includes off-axis, date-line, boundary and polar cells', () => {
  for (let level = 4; level <= 30; level++) {
    const n = 2 ** level;
    const addresses = [[0, 0], [n - 1, n - 1], [0, n - 1], [n - 1, 0],
      [n / 2 - 1, n / 2 - 1], [n / 2, n / 2], [n / 2 - 1, n / 2], [n / 2, n / 2 - 1],
      [Math.floor(n * 0.173), Math.floor(n * 0.819)],
      [Math.floor(n * 0.731), Math.floor(n * 0.291)]];
    for (const face of faces) for (const [x, y] of addresses) checkCell({ face, level, x, y });
  }
});

test('date-line arcs stay narrow and unwrapped; rounding reserve is outward', () => {
  const b = bounds(root('nz'));
  assert.ok(b.west > 134.99999999999 && b.west < 135);
  assert.ok(b.east > 225 && b.east < 225.00000000001);
  const fine = bounds({ face: 'nz', level: 30, x: 2 ** 29, y: 123456789 });
  assert.ok(fine.east - fine.west < 1e-6);
  const nearPole = bounds({ face: 'py', level: 30, x: 2 ** 29 + 1, y: 2 ** 29 + 1 });
  assert.ok(nearPole.east - nearPole.west < 180);
  assert.ok(nearPole.north > 89.999999);
});

test('malformed faces, levels and addresses are rejected without coercion', () => {
  const valid = root('pz');
  for (const input of [undefined, null, {}, [], 1, 'pz',
    ...['PX', '', 0, null].map(face => ({ ...valid, face })),
    ...[-1, 31, 0.5, NaN, Infinity, '1', null].map(level => ({ ...valid, level })),
    ...['x', 'y'].flatMap(axis => [-1, 1, 0.5, NaN, Infinity, '0', null, undefined]
      .map(value => ({ ...valid, [axis]: value }))),
    { face: 'py', level: 30, x: 2 ** 30, y: 0 }]) {
    assert.throws(() => bounds(input), RangeError);
  }
  assert.deepEqual(valid, root('pz'));
});

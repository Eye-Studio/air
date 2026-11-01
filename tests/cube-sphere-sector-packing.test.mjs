import test from 'node:test';
import assert from 'node:assert/strict';
import { createCubeSphereSector, packCubeSphereSectorView } from '../engine/geometry/cube-sphere-sector.mjs';

const axes = ['x', 'y', 'z'];
const make = cell => createCubeSphereSector({ cell, radius: 6371000, minimumHeight: -12000, maximumHeight: 10000 });

test('view packing owns192 bytes, outward bounds and explicit coefficient-error enclosures', () => {
  for (const face of ['px', 'nx', 'py', 'ny', 'pz', 'nz']) for (const level of [0, 17, 30]) {
    const count = 2 ** level;
    const sector = make({ face, level, x: Math.floor(count * .375), y: Math.floor(count * .625) });
    const bodyCenter = { x: 1e12, y: -1e12, z: 1e12 };
    const camera = { x: bodyCenter.x + 321.125, y: bodyCenter.y + 1234.5, z: bodyCenter.z + 6371001.25 };
    const origin = axes.map(axis => camera[axis] - bodyCenter[axis]);
    const packed = packCubeSphereSectorView(sector, { camera, bodyCenter });
    assert.equal(packed.length, 48); assert.equal(packed.byteLength, 192);
    assert.equal(packed[3], 1); assert.equal(packed[7], 1);
    assert.ok(packed.every(Number.isFinite));
    for (let axis = 0; axis < 3; axis++) {
      assert.ok(packed[axis] <= sector.bounds.min[axes[axis]] - origin[axis]);
      assert.ok(packed[4 + axis] >= sector.bounds.max[axes[axis]] - origin[axis]);
    }
    sector.planes.forEach((plane, i) => {
      const offset = plane.reduce((sum, value, axis) => sum + value * origin[axis], 0);
      for (let axis = 0; axis < 3; axis++) assert.ok(packed[28 + 4 * i + axis] >= Math.abs(plane[axis] - packed[8 + 4 * i + axis]));
      assert.ok(packed[31 + 4 * i] >= Math.abs(offset - packed[11 + 4 * i]));
    });
  }
});

test('planet-scale body translation cancels before f32 conversion', () => {
  const sector = make({ face: 'pz', level: 17, x: 65536, y: 65536 });
  const local = { x: 321.125, y: 1234.5, z: 6371001.25 };
  const bodyCenter = { x: 1e12, y: -1e12, z: 1e12 };
  const camera = Object.fromEntries(axes.map(axis => [axis, local[axis] + bodyCenter[axis]]));
  assert.deepEqual(packCubeSphereSectorView(sector, { camera, bodyCenter }),
    packCubeSphereSectorView(sector, { camera: local }));
});

test('deep-cell parallel f32 normals retain distinct translated plane intercepts', () => {
  const sector = make({ face: 'pz', level: 30, x: 712345678, y: 612345678 });
  const count = 2 ** 30, u = 2 * (sector.cell.x + .5) / count - 1, v = 2 * (sector.cell.y + .5) / count - 1;
  const scale = 6371000 / Math.hypot(u, v, 1), camera = { x: u * scale, y: v * scale, z: scale };
  const packed = packCubeSphereSectorView(sector, { camera });
  assert.equal(packed[10], -packed[14], 'opposite normals collapse to parallel values in f32');
  assert.ok(packed[11] > 0 && packed[15] > 0, 'finite cell width is retained in translated offsets');
  assert.ok(packed[11] + packed[15] < .1, 'not a planet-sized precision allowance');
});

test('packing is independent per call and rejects foreign descriptors or invalid view data', () => {
  const sector = make({ face: 'nz', level: 0, x: 0, y: 0 });
  const camera = { x: 0, y: 0, z: -6371001 };
  const before = packCubeSphereSectorView(sector, { camera });
  const other = packCubeSphereSectorView(sector, { camera }); other.fill(NaN);
  assert.deepEqual(packCubeSphereSectorView(sector, { camera }), before);
  assert.throws(() => packCubeSphereSectorView({ ...sector }, { camera }), /Owned/);
  for (const axis of axes) for (const value of [NaN, Infinity, -Infinity]) {
    assert.throws(() => packCubeSphereSectorView(sector, { camera: { ...camera, [axis]: value } }));
  }
  assert.throws(() => packCubeSphereSectorView(sector, { camera: { x: 1e300, y: 0, z: 0 } }), /overflow/);
});

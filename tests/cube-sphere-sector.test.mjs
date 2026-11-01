import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCubeSphereSector,
  intersectCubeSphereSector,
} from '../engine/geometry/cube-sphere-sector.mjs';

const vector = ([x, y, z]) => ({ x, y, z });
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const unit = a => a.map(value => value / Math.hypot(...a));
const scale = (a, factor) => a.map(value => value * factor);
const faceAxes = {
  px: [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  nx: [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  py: [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
  ny: [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  pz: [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
  nz: [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
};
const facePoint = (face, u, v) => faceAxes[face][0].map((n, i) =>
  n + u * faceAxes[face][1][i] + v * faceAxes[face][2][i]);
const rootCell = face => ({ face, level: 0, x: 0, y: 0 });
const make = (overrides = {}) => createCubeSphereSector({
  cell: rootCell('pz'), radius: 4.5, minimumHeight: 0, maximumHeight: 0.5,
  ...overrides,
});
const ray = (origin, direction, extra = {}) => ({
  origin: vector(origin), direction: vector(direction), ...extra,
});

function close(actual, expected, tolerance = 1e-9) {
  assert.ok(Number.isFinite(actual), `nonfinite result: ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tolerance,
    `${actual} differs from ${expected} by more than ${tolerance}`);
}

function intervals(actual, expected, tolerance = 1e-9) {
  assert.ok(Array.isArray(actual));
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < actual.length; i++) {
    assert.equal(actual[i].length, 2);
    close(actual[i][0], expected[i][0], tolerance);
    close(actual[i][1], expected[i][1], tolerance);
    assert.ok(actual[i][0] <= actual[i][1]);
    if (i) assert.ok(actual[i - 1][1] < actual[i][0], 'intervals are sorted and disjoint');
  }
}

test('sector exposes a frozen cell and five inward angular planes', () => {
  const cell = { face: 'nz', level: 3, x: 3, y: 4 };
  const sector = make({ cell, radius: 100, minimumHeight: -2, maximumHeight: 7 });
  assert.ok(Object.isFrozen(sector));
  assert.ok(Object.isFrozen(sector.cell));
  assert.deepEqual(sector.cell, cell);
  assert.equal(sector.radius, 100);
  assert.equal(sector.minimumRadius, 98);
  assert.equal(sector.maximumRadius, 107);
  assert.ok(Object.isFrozen(sector.planes));
  assert.equal(sector.planes.length, 5);
  const center = facePoint('nz', -0.125, 0.125);
  for (const plane of sector.planes) {
    assert.ok(Object.isFrozen(plane));
    assert.equal(plane.length, 3);
    assert.ok(plane.every(Number.isFinite));
    assert.ok(Math.hypot(...plane) > 0);
    assert.ok(dot(plane, center) > 0);
    for (const u of [-0.25, 0]) {
      for (const v of [0, 0.25]) assert.ok(dot(plane, facePoint('nz', u, v)) >= -1e-14);
    }
  }
  assert.ok(dot(sector.planes[4], facePoint('nz', 0, 0)) > 0);
  assert.ok(dot(sector.planes[4], facePoint('pz', 0, 0)) < 0);
});

test('prior nz centroid direction meets the exact sphere, not its planar corner fan', () => {
  const radius = 6371000;
  const lat = -2.3777278055 * Math.PI / 180;
  const lon = 177.620222106 * Math.PI / 180;
  const direction = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
  const u = direction[0] / direction[2];
  const v = -direction[1] / direction[2];
  const level = 8;
  const count = 2 ** level;
  const cell = { face: 'nz', level, x: Math.floor((u + 1) * count / 2), y: Math.floor((v + 1) * count / 2) };
  const sector = make({ cell, radius, minimumHeight: 0, maximumHeight: 0 });
  const origin = scale(direction, radius + 1000);
  const inward = scale(direction, -1);
  const hits = intersectCubeSphereSector(sector, ray(origin, inward));
  intervals(hits, [[1000, 1000]], 2e-6);
  for (const t of hits.flat()) {
    close(Math.hypot(...origin.map((value, i) => value + t * inward[i])), radius, 2e-6);
  }
});

test('shell subtraction preserves two intervals, including a ray starting in the shell', () => {
  const innerX = Math.sqrt(4.5 ** 2 - 4 ** 2);
  intervals(intersectCubeSphereSector(make(), ray([-6, 0, 4], [1, 0, 0])),
    [[3, 6 - innerX], [6 + innerX, 9]]);
  intervals(intersectCubeSphereSector(make(), ray([-2.5, 0, 4], [1, 0, 0])),
    [[0, 2.5 - innerX], [2.5 + innerX, 5.5]]);
  intervals(intersectCubeSphereSector(make(), ray([0, 0, 4], [1, 0, 0])), [[innerX, 3]]);
});

test('flat shells retain both isolated roots and a tangent as closed point intervals', () => {
  const sector = make({ radius: 5, maximumHeight: 0 });
  intervals(intersectCubeSphereSector(sector, ray([-6, 0, 4], [1, 0, 0])), [[3, 3], [9, 9]]);
  intervals(intersectCubeSphereSector(sector, ray([-1, 0, 5], [1, 0, 0])), [[1, 1]]);
  intervals(intersectCubeSphereSector(sector, ray([0, 0, 5], [0, 0, 1])), [[0, 0]]);
});

test('angular cone and front hemisphere reject sphere hits outside the cell', () => {
  const sector = make({ radius: 5, maximumHeight: 0 });
  for (const direction of [[1, 0, 0], [0, 0, -1], [0, 1, 0]]) {
    intervals(intersectCubeSphereSector(sector, ray([0, 0, 0], direction)), []);
  }
  const cell = { face: 'pz', level: 2, x: 1, y: 2 };
  const narrow = make({ cell, radius: 5, maximumHeight: 0 });
  intervals(intersectCubeSphereSector(narrow, ray([0, 0, 0], unit([-0.25, 0.25, 1]))), [[5, 5]]);
  for (const p of [[0.01, 0.25, 1], [-0.51, 0.25, 1], [-0.25, -0.01, 1], [-0.25, 0.51, 1]]) {
    intervals(intersectCubeSphereSector(narrow, ray([0, 0, 0], unit(p))), []);
  }
});

test('angular boundaries clip a finite shell interval independently of radial roots', () => {
  const sector = make({ radius: 1, maximumHeight: 9 });
  intervals(intersectCubeSphereSector(sector, ray([-8, 0, 4], [1, 0, 0])), [[4, 12]]);
});

test('nonunit directions preserve ray parameters and explicit clipping bounds', () => {
  const innerX = Math.sqrt(4.5 ** 2 - 4 ** 2);
  intervals(intersectCubeSphereSector(make(), ray([-6, 0, 4], [2, 0, 0])),
    [[1.5, (6 - innerX) / 2], [(6 + innerX) / 2, 4.5]]);
  intervals(intersectCubeSphereSector(make(), ray([-6, 0, 4], [1, 0, 0], { minT: 3.25, maxT: 8.5 })),
    [[3.25, 6 - innerX], [6 + innerX, 8.5]]);
  intervals(intersectCubeSphereSector(make(), ray([-6, 0, 4], [1, 0, 0], { minT: 4, maxT: 8 })), []);
  intervals(intersectCubeSphereSector(make(), ray([-6, 0, 4], [1, 0, 0], { minT: 3, maxT: 3 })), [[3, 3]]);
});

test('body translation at 1e12 does not change local sphere roots', () => {
  const bodyCenter = { x: 1e12, y: -1e12, z: 1e12 };
  const origin = [-6 + bodyCenter.x, bodyCenter.y, 4 + bodyCenter.z];
  const innerX = Math.sqrt(4.5 ** 2 - 16);
  intervals(intersectCubeSphereSector(make(), ray(origin, [1, 0, 0], { bodyCenter })),
    [[3, 6 - innerX], [6 + innerX, 9]]);
});

test('all face axes, poles, cube edges and corners have inclusive radial coverage', () => {
  for (const face of Object.keys(faceAxes)) {
    const sector = make({ cell: rootCell(face), radius: 10, maximumHeight: 0 });
    for (const [u, v] of [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1]]) {
      const direction = unit(facePoint(face, u, v));
      intervals(intersectCubeSphereSector(sector, ray([0, 0, 0], direction)), [[10, 10]], 1e-7);
    }
  }
});

test('adjacent refined cells both include their shared angular seam', () => {
  for (const x of [0, 1]) {
    const sector = make({ cell: { face: 'pz', level: 1, x, y: 1 }, radius: 10, maximumHeight: 0 });
    intervals(intersectCubeSphereSector(sector, ray([0, 0, 0], unit([0, 0.5, 1]))), [[10, 10]], 1e-7);
  }
});

test('curved bounds contain face-centre and edge extrema absent from corner-only bounds', () => {
  const sector = make({ radius: 10, minimumHeight: -1, maximumHeight: 2 });
  assert.ok(Object.isFrozen(sector.bounds)); assert.ok(Object.isFrozen(sector.bounds.min));
  assert.ok(Object.isFrozen(sector.bounds.max));
  close(sector.bounds.min.z, 9 / Math.sqrt(3), 1e-10);
  close(sector.bounds.max.z, 12, 1e-10);
  for (const axis of ['x', 'y']) {
    close(sector.bounds.min[axis], -12 / Math.sqrt(2), 1e-10);
    close(sector.bounds.max[axis], 12 / Math.sqrt(2), 1e-10);
  }
  assert.ok(sector.bounds.max.z >= 12, 'not an inscribed corner plane');
});

test('sampled interiors and boundaries of all face shells remain inside the curved bounds', () => {
  let seed = 0x41cf0123, samples = 0;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (const face of Object.keys(faceAxes)) for (const level of [0, 1, 8, 17, 30]) {
    const count = 2 ** level, cell = { face, level, x: Math.floor(random() * count), y: Math.floor(random() * count) };
    const sector = make({ cell, radius: 6371000, minimumHeight: -12000, maximumHeight: 10000 });
    for (let i = 0; i < 150; i++) {
      const u = 2 * (cell.x + (i % 3 === 0 ? 0 : i % 3 === 1 ? 1 : random())) / count - 1;
      const v = 2 * (cell.y + (i % 3 === 0 ? 1 : i % 3 === 1 ? 0 : random())) / count - 1;
      const r = i % 3 === 0 ? sector.minimumRadius : i % 3 === 1 ? sector.maximumRadius
        : sector.minimumRadius + random() * (sector.maximumRadius - sector.minimumRadius);
      const p = scale(unit(facePoint(face, u, v)), r);
      for (let axis = 0; axis < 3; axis++) {
        const name = ['x', 'y', 'z'][axis];
        assert.ok(p[axis] >= sector.bounds.min[name] && p[axis] <= sector.bounds.max[name], `${face}/${level}/${name}`);
      }
      samples++;
    }
  }
  assert.equal(samples, 4500);
});

test('rays starting on deep-cell angular edges are not numerically culled', () => {
  let seed = 0x9123fd42;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  for (const face of Object.keys(faceAxes)) for (const level of [8, 17, 30]) {
    const count = 2 ** level, cell = { face, level, x: Math.floor(random() * count), y: Math.floor(random() * count) };
    const sector = make({ cell, radius: 6371000, minimumHeight: -10, maximumHeight: 10 });
    for (let i = 0; i < 60; i++) {
      const u = 2 * (cell.x + (i % 2)) / count - 1;
      const v = 2 * (cell.y + random()) / count - 1;
      const direction = unit(facePoint(face, u, v)), origin = scale(direction, 6371000);
      const result = intersectCubeSphereSector(sector, ray(origin, scale(direction, -1)));
      assert.ok(result.some(([a, b]) => a === 0 && b >= 0), `${face}/${level}: excluded origin on cell edge`);
    }
  }
});

test('invalid cells, nonfinite radii, reversed heights and collapsed radial domains reject', () => {
  for (const cell of [
    { face: 'bad', level: 0, x: 0, y: 0 },
    { face: 'pz', level: -1, x: 0, y: 0 },
    { face: 'pz', level: 1.5, x: 0, y: 0 },
    { face: 'pz', level: 1, x: -1, y: 0 },
    { face: 'pz', level: 1, x: 2, y: 0 },
    { face: 'pz', level: 1, x: 0, y: 2 },
    { face: 'pz', level: 1, x: 0.5, y: 0 },
    { face: 'pz', level: Infinity, x: 0, y: 0 },
  ]) assert.throws(() => make({ cell }));
  for (const radius of [0, -1, NaN, Infinity, -Infinity]) assert.throws(() => make({ radius }));
  for (const key of ['minimumHeight', 'maximumHeight']) {
    for (const value of [NaN, Infinity, -Infinity]) assert.throws(() => make({ [key]: value }));
  }
  assert.throws(() => make({ minimumHeight: 1, maximumHeight: 0 }));
  assert.throws(() => make({ minimumHeight: -5, maximumHeight: -4.5 }));
});

test('nonfinite ray data, zero directions and reversed parameter ranges reject', () => {
  const sector = make();
  for (const key of ['origin', 'direction', 'bodyCenter']) {
    for (const axis of ['x', 'y', 'z']) {
      for (const value of [NaN, Infinity, -Infinity]) {
        const bad = { x: 0, y: 0, z: 1, [axis]: value };
        assert.throws(() => intersectCubeSphereSector(sector, { ...ray([0, 0, 10], [0, 0, -1]), [key]: bad }));
      }
    }
  }
  assert.throws(() => intersectCubeSphereSector(sector, ray([0, 0, 10], [0, 0, 0])));
  for (const key of ['minT', 'maxT']) {
    for (const value of [NaN, Infinity, -Infinity]) {
      assert.throws(() => intersectCubeSphereSector(sector, ray([0, 0, 10], [0, 0, -1], { [key]: value })));
    }
  }
  assert.throws(() => intersectCubeSphereSector(sector, ray([0, 0, 10], [0, 0, -1], { minT: 2, maxT: 1 })));
});

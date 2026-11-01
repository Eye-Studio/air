import test from 'node:test';
import assert from 'node:assert/strict';
import { CUBE_FACES } from '../engine/geometry/cube-sphere.mjs';
import { createPlanetSurfaceCellMesh } from '../engine/terrain/planet-surface-mesh.mjs';

const sides = ['minU', 'maxU', 'minV', 'maxV'];
const R = 6371000;
const field = (lat, lon) => 100 + 5 * Math.sin(lat * Math.PI / 180) * Math.cos(lon * Math.PI / 180);
function mesh(cell, edgeRefinement, cells = 4) {
  const geographic = [];
  const result = createPlanetSurfaceCellMesh({ cell, radius: R, generation: 'stitched-v1', cells, edgeRefinement,
    relief: { verticalCrs: 3855, sampleHeight(lat, lon) { geographic.push([lat, lon]); return field(lat, lon); } } });
  return { ...result, geographic };
}
function cube(geo) {
  const [lat, lon] = geo.map(value => value * Math.PI / 180);
  const d = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
  const max = Math.max(...d.map(Math.abs)); return d.map(value => value / max);
}
function uv(face, p) {
  switch (face) {
    case 'px': return [-p[2], p[1]];
    case 'nx': return [p[2], p[1]];
    case 'py': return [p[0], -p[2]];
    case 'ny': return [p[0], p[2]];
    case 'pz': return [p[0], p[1]];
    case 'nz': return [-p[0], p[1]];
  }
}
const world = (m, i) => ['x', 'y', 'z'].map((axis, k) => m.anchor[axis] + m.positions[i * 3 + k]);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

test('all face/edge-mask combinations preserve cell area, winding and nondegenerate topology', () => {
  for (const face of CUBE_FACES) for (let mask = 0; mask < 16; mask++) {
    const edges = Object.fromEntries(sides.map((side, i) => [side, Boolean(mask & 2 ** i)]));
    const m = mesh({ face, level: 3, x: 3, y: 4 }, edges);
    assert.equal(m.geographic.length, m.positions.length / 3);
    assert.deepEqual(m.edgeRefinement, edges); assert.ok(Object.isFrozen(m.edgeRefinement));
    let area = 0;
    for (let i = 0; i < m.indices.length; i += 3) {
      const ids = [...m.indices.subarray(i, i + 3)], p = ids.map(id => uv(face, cube(m.geographic[id])));
      const signed = ((p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0])) / 2;
      assert.ok(signed > 0); area += signed;
      const [a, b, c] = ids.map(id => world(m, id));
      const n = cross(b.map((v, k) => v - a[k]), c.map((v, k) => v - a[k]));
      assert.ok(n.reduce((sum, v, k) => sum + v * a[k], 0) > 0);
    }
    assert.ok(Math.abs(area - (2 / 8) ** 2) < 1e-12, face + '/' + mask);
    for (const [side, active] of Object.entries(edges)) {
      const axis = side.endsWith('U') ? 0 : 1, other = 1 - axis;
      const value = side.startsWith('min') ? axis === 0 ? -.25 : 0 : axis === 0 ? 0 : .25;
      const endpoints = m.geographic.map(g => uv(face, cube(g))).filter(p => Math.abs(p[axis] - value) < 1e-13);
      assert.equal(new Set(endpoints.map(p => Math.round(p[other] * 1024))).size, active ? 9 : 5);
    }
  }
});

test('coarse stitched boundary equals both finer siblings rather than spanning their middle vertices', () => {
  for (const face of CUBE_FACES) {
    const coarse = mesh({ face, level: 2, x: 1, y: 1 }, { maxU: true });
    const fine = [2, 3].map(y => mesh({ face, level: 3, x: 4, y }, {}));
    const key = geo => cube(geo).map(v => Math.round(v * 1024)).join(':');
    const fineEdge = new Map();
    for (const m of fine) for (let j = 0; j <= 4; j++) fineEdge.set(key(m.geographic[j * 5]), { m, i: j * 5 });
    let matched = 0;
    for (let i = 0; i < coarse.geographic.length; i++) {
      const other = fineEdge.get(key(coarse.geographic[i])); if (!other) continue;
      matched++;
      const a = world(coarse, i), b = world(other.m, other.i);
      assert.ok(Math.hypot(...a.map((v, k) => v - b[k])) <= coarse.maxPackingErrorMeters + other.m.maxPackingErrorMeters + 1e-8);
    }
    assert.equal(matched, 9);
  }
});

test('edge inputs snapshot before callbacks and invalid/budget requests reject before sampling', () => {
  let calls = 0;
  const opts = { cell: { face: 'pz', level: 4, x: 8, y: 8 }, radius: R, generation: 'edge-input', cells: 4,
    relief: { verticalCrs: 3855, sampleHeight() { calls++; return 0; } } };
  for (const edgeRefinement of [null, [], { minU: 1 }, { get maxV() { throw Error('getter ran'); } }]) {
    assert.throws(() => createPlanetSurfaceCellMesh({ ...opts, edgeRefinement }), /edge refinement/);
  }
  assert.throws(() => createPlanetSurfaceCellMesh({ ...opts, cells: 256, edgeRefinement: { minU: true } }), /stitched cell allocation/);
  assert.equal(calls, 0);
  const edgeRefinement = { minU: true };
  const m = createPlanetSurfaceCellMesh({ ...opts, edgeRefinement,
    relief: { verticalCrs: 3855, sampleHeight() { edgeRefinement.minU = false; return 0; } } });
  assert.equal(m.edgeRefinement.minU, true);
  assert.ok(m.positions.length > 25 * 3);
});

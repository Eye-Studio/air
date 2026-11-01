import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetMeshCover } from '../engine/terrain/planet-mesh-cover.mjs';

const R = 6371000;
const source = () => ({ verticalCrs: 3855, sampleHeight: (lat, lon) => 100 + 5 * Math.sin(lat * Math.PI / 180) * Math.cos(lon * Math.PI / 180) });
const defaults = () => ({ generation: 'whole-cover', radius: R, relief: source(), cells: 4, maxLeaves: 512 });
function position(mesh, index) { return ['x', 'y', 'z'].map((axis, k) => mesh.anchor[axis] + mesh.positions[index * 3 + k]); }

function manifold(cover) {
  const nodes = new Map(), edges = new Map();
  // Recover dyadic cube coordinates from observed radial vertices, independent
  // of the planner's line grouping and the mesher's index construction.
  const deepest = Math.max(...cover.plan.cells.map(cell => cell.level));
  const scale = 2 ** deepest * cover.meshes[0].cells * 2;
  for (const mesh of cover.meshes) {
    const ids = [];
    for (let i = 0; i < mesh.positions.length / 3; i++) {
      const p = position(mesh, i), max = Math.max(...p.map(Math.abs));
      const key = p.map(value => Math.round(value / max * scale)).join(':');
      if (nodes.has(key)) {
        const old = nodes.get(key), distance = Math.hypot(...p.map((value, axis) => value - old.p[axis]));
        assert.ok(distance <= mesh.maxPackingErrorMeters + old.error + 2e-8, 'shared edge reconstruction');
        assert.deepEqual([...mesh.bodyHigh.subarray(i * 3, i * 3 + 3)], old.high, 'shared body-high bytes');
        assert.deepEqual([...mesh.bodyLow.subarray(i * 3, i * 3 + 3)], old.low, 'shared body-low bytes');
      } else nodes.set(key, { p, error: mesh.maxPackingErrorMeters,
        high: [...mesh.bodyHigh.subarray(i * 3, i * 3 + 3)], low: [...mesh.bodyLow.subarray(i * 3, i * 3 + 3)] });
      ids.push(key);
    }
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const [a, b, c] = [...mesh.indices.subarray(i, i + 3)].map(id => ids[id]);
      assert.equal(new Set([a, b, c]).size, 3);
      for (const [from, to] of [[a, b], [b, c], [c, a]]) {
        const forward = from < to, key = forward ? from + '/' + to : to + '/' + from;
        const edge = edges.get(key) ?? { count: 0, orientation: 0 };
        edge.count++; edge.orientation += forward ? 1 : -1; edges.set(key, edge);
      }
    }
  }
  for (const [key, edge] of edges) {
    assert.equal(edge.count, 2, 'closed two-triangle edge: ' + key);
    assert.equal(edge.orientation, 0, 'opposite edge orientation: ' + key);
  }
  const triangles = cover.meshes.reduce((sum, m) => sum + m.indices.length / 3, 0);
  assert.equal(nodes.size - edges.size + triangles, 2, 'closed sphere Euler characteristic');
  return { vertices: nodes.size, triangles };
}

test('six complete root meshes join at all faces, dateline and poles into one closed sphere', () => {
  const cover = createPlanetMeshCover(defaults());
  assert.equal(cover.meshes.length, 6); assert.equal(cover.plan.cells.length, 6);
  assert.ok(Object.isFrozen(cover) && Object.isFrozen(cover.meshes));
  const counts = manifold(cover); assert.equal(counts.triangles, 6 * 4 * 4 * 2);
});

test('deep multi-face detail is closed without skirts, T junctions, duplicate faces or hanging rectangles', () => {
  for (const refine of [
    [{ face: 'px', level: 5, x: 0, y: 0 }],
    [{ face: 'pz', level: 5, x: 15, y: 15 }, { face: 'nz', level: 3, x: 7, y: 0 }],
  ]) {
    const cover = createPlanetMeshCover({ ...defaults(), refine });
    assert.ok(cover.meshes.length > 6); assert.ok(cover.meshes.some(m => Object.values(m.edgeRefinement).some(Boolean)));
    assert.equal(cover.payloadBytes, cover.meshes.reduce((sum, m) => sum + m.positions.byteLength + m.indices.byteLength + m.heights.byteLength
      + m.bodyHigh.byteLength + m.bodyLow.byteLength, 0));
    assert.ok(cover.payloadBytes <= cover.upperPayloadBytes);
    for (const m of cover.meshes) { assert.equal(m.generation, cover.generation); assert.ok(m.maxBodySplitErrorMeters < 1e-7); }
    manifold(cover);
  }
});

test('all demands and output budgets are checked before sampling, no partial cover escapes failure', () => {
  let calls = 0;
  const opts = { ...defaults(), relief: { verticalCrs: 3855, sampleHeight() { calls++; return 0; } } };
  for (const patch of [{ maxPayloadBytes: 1 }, { maxPayloadBytes: NaN }, { cells: 256 }, { radius: 0 },
    { refine: [{ face: 'px', level: 5, x: 0, y: 0 }], maxLeaves: 6 },
    { relief: { verticalCrs: 4326, sampleHeight() { calls++; return 0; } } },
    { relief: { verticalCrs: 3855, get sampleHeight() { throw Error('getter ran'); } } }]) {
    assert.throws(() => createPlanetMeshCover({ ...opts, ...patch }));
  }
  assert.equal(calls, 0);
  assert.throws(() => createPlanetMeshCover({ ...opts, relief: { verticalCrs: 3855, sampleHeight() { throw Error('source failed'); } } }), /source failed/);
});

test('one captured source method and generation are used for every chunk; outputs own their arrays', () => {
  let calls = 0;
  const relief = { verticalCrs: 3855, sampleHeight() {
    assert.equal(this, relief); calls++; relief.sampleHeight = () => { throw Error('replacement'); }; return 7;
  } };
  const a = createPlanetMeshCover({ ...defaults(), relief }), b = createPlanetMeshCover(defaults());
  assert.equal(calls, a.meshes.reduce((sum, m) => sum + m.heights.length, 0));
  assert.ok(a.meshes.every(m => m.heights.every(h => h === 7)));
  a.meshes[0].positions.fill(0);
  assert.ok(b.meshes[0].positions.some(value => value !== 0));
});

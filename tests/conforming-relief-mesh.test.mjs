import test from 'node:test';
import assert from 'node:assert/strict';
import { createPointPolynomialFixture } from './helpers/point-polynomial-source.mjs';
import { preparePolynomialReliefSource } from '../engine/terrain/polynomial-relief-source.mjs';
import { createConformingReliefMesh } from '../engine/terrain/conforming-relief-mesh.mjs';

function setup(origin = [179.9, 40], heightScale = .01) {
  const input = createPointPolynomialFixture({ step: .0002, origin, heightScale });
  const source = preparePolynomialReliefSource({ snapshot: input.snapshot, generation: 'joined-v1' });
  const rectangle = { west: origin[0] + .00005, east: origin[0] + .00075, south: 39.99925, north: 39.99995 };
  return { source, rectangle };
}
function topology(mesh) {
  const edges = new Map(), xy = mesh.geographicCoordinates, r = mesh.rectangle;
  let area = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const ids = Array.from(mesh.indices.subarray(t, t + 3));
    const [a, b, c] = ids.map(i => [xy[i * 2], xy[i * 2 + 1]]);
    const signed = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    assert.ok(signed > 0); area += signed;
    for (let j = 0; j < 3; j++) {
      const a = ids[j], b = ids[(j + 1) % 3], key = Math.min(a, b) + ':' + Math.max(a, b);
      if (!edges.has(key)) edges.set(key, []);
      edges.get(key).push([a, b]);
    }
  }
  for (const list of edges.values()) {
    if (list.length === 2) assert.deepEqual(list[0], list[1].slice().reverse());
    else {
      assert.equal(list.length, 1);
      const [a, b] = list[0];
      const outer = [r.west, r.east].some(x => xy[a * 2] === x && xy[b * 2] === x)
        || [r.south, r.north].some(y => xy[a * 2 + 1] === y && xy[b * 2 + 1] === y);
      assert.ok(outer, 'an unpaired edge inside the requested region is a crack/T junction');
    }
  }
  const expected = (r.east - r.west) * (r.north - r.south);
  assert.ok(Math.abs(area - expected) <= expected * 1e-9);
}
test('one canonical vertex/index ownership closes adaptive inter-fragment boundaries', () => {
  const { source, rectangle } = setup();
  const mesh = createConformingReliefMesh({ source, rectangle, positionErrorMeters: .01 });
  topology(mesh);
  assert.ok(mesh.fragments > 4 && mesh.leaves.length > mesh.fragments);
  assert.ok(mesh.boundaryVertexCounts.some(n => n > 4), 'fixture requires an inserted edge endpoint');
  assert.ok(mesh.boundedPositionErrorMeters <= .01);
  assert.ok(mesh.maxPackingErrorMeters <= mesh.packingReserveMeters);
  assert.equal(mesh.gpuAdmitted, false); assert.equal(mesh.arithmeticCertified, false);
  let checks = 0;
  for (let at = 0; at < mesh.indices.length; at += 3) {
    const ids = Array.from(mesh.indices.subarray(at, at + 3));
    for (const w of [[1 / 3, 1 / 3, 1 / 3], [.1, .2, .7], [.5, .5, 0], [0, .5, .5], [.5, 0, .5]]) {
    const lon = ids.reduce((n, id, i) => n + w[i] * mesh.geographicCoordinates[id * 2], 0);
    const lat = ids.reduce((n, id, i) => n + w[i] * mesh.geographicCoordinates[id * 2 + 1], 0);
    const r = mesh.radius + source.sampleHeight(lat, lon), phi = lat * Math.PI / 180, lambda = (lon - mesh.longitudeShiftDegrees) * Math.PI / 180;
    const expected = [r * Math.cos(phi) * Math.sin(lambda), r * Math.sin(phi), r * Math.cos(phi) * Math.cos(lambda)];
    const actual = ['x', 'y', 'z'].map((axis, k) => mesh.anchor[axis] + ids.reduce((n, id, i) => n + w[i] * mesh.positions[id * 3 + k], 0));
    const error = Math.hypot(...actual.map((n, k) => n - expected[k]));
    assert.ok(error <= mesh.leaves[mesh.triangleOwners[at / 3]].boundedPositionErrorMeters);
    checks++;
    }
  }
  assert.ok(checks > 100);
});
test('seam-spanning longitude patch stays conforming and budgets reject atomically', () => {
  const input = setup([179.9995, 40]);
  topology(createConformingReliefMesh({ ...input, positionErrorMeters: .01 }));
  for (const budgets of [{ maxLeaves: 1 }, { maxVertices: 1 }, { maxTriangles: 1 }, { maxPayloadBytes: 1 }])
    assert.throws(() => createConformingReliefMesh({ ...input, positionErrorMeters: .01, ...budgets }), /budget|maxVertices exceeded|maxTriangles exceeded/);
  assert.throws(() => createConformingReliefMesh({ ...input, source: { ...input.source }, positionErrorMeters: .01 }), /Owned/);
});

test('extreme source relief rejects rather than exceeding the unchanged total leaf budget', () => {
  assert.throws(() => createConformingReliefMesh({ ...setup([179.9, 40], 1), positionErrorMeters: .01 }), /refinement budget/);
});

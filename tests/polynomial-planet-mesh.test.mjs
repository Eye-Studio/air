import test from 'node:test';
import assert from 'node:assert/strict';
import { createPolynomialPlanetMesh } from '../engine/terrain/source-aligned-planet-mesh.mjs';
import { createBilinearHeightPatch, composeSmoothstepHeightPatch } from '../engine/terrain/blended-height-error.mjs';
import { evaluateBernsteinPatch } from '../engine/terrain/bernstein-patch.mjs';

const radius = 6371000, RAD = Math.PI / 180;
const patch = () => composeSmoothstepHeightPatch({ parent: createBilinearHeightPatch([100, 120, 90, 110]),
  detail: createBilinearHeightPatch([140, 100, 130, 180]), weightX: { start: .1, end: .9 }, weightY: { start: 0, end: 1 } });
const options = () => ({ patch: patch(), longitudeDegrees: [86.9, 86.901], latitudeDegrees: [28, 27.999],
  radius, generation: 'polynomial-v1', positionErrorMeters: .02 });

test('shared cooker bounds the entire nonlinear polynomial fragment against packed triangles', () => {
  const input = options(), mesh = createPolynomialPlanetMesh(input);
  let checked = 0;
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const ids = Array.from(mesh.indices.subarray(t, t + 3));
    for (const weights of [[1 / 3, 1 / 3, 1 / 3], [.7, .1, .2]]) {
      const uv = [0, 1].map(k => ids.reduce((n, id, i) => n + weights[i] * mesh.sourceCoordinates[id * 2 + k] / 2, 0));
      const h = evaluateBernsteinPatch(input.patch, ...uv), lon = (86.9 + .001 * uv[0]) * RAD, lat = (28 - .001 * uv[1]) * RAD;
      const expected = [(radius + h) * Math.cos(lat) * Math.sin(lon), (radius + h) * Math.sin(lat), (radius + h) * Math.cos(lat) * Math.cos(lon)];
      const actual = ['x', 'y', 'z'].map((axis, k) => mesh.anchor[axis] + ids.reduce((n, id, i) => n + weights[i] * mesh.positions[id * 3 + k], 0));
      assert.ok(Math.hypot(...actual.map((n, k) => n - expected[k])) <= mesh.boundedPositionErrorMeters + 1e-7);
      checked++;
    }
  }
  assert.ok(checked > 100);
  assert.ok(mesh.boundedPositionErrorMeters <= input.positionErrorMeters);
  assert.equal(mesh.gpuAdmitted, false); assert.equal(mesh.arithmeticCertified, false);
  assert.equal(mesh.sourceKind, 'BernsteinPolynomial');
});
test('polynomial source inputs are owned and budgets/domain errors fail closed', () => {
  const input = options(), first = createPolynomialPlanetMesh(input);
  input.longitudeDegrees[0] = 0;
  assert.equal(first.generation, 'polynomial-v1');
  assert.throws(() => createPolynomialPlanetMesh({ ...options(), maxLeaves: 1 }), /budget/);
  for (const values of [[87, 86], [0, 6], [0, Infinity], Array(2)])
    assert.throws(() => createPolynomialPlanetMesh({ ...options(), longitudeDegrees: values }));
  assert.throws(() => createPolynomialPlanetMesh({ ...options(), latitudeDegrees: [86, 85] }), /nonpolar/);
});
test('source numeric allowance is reserved inside the target, never added outside it', () => {
  const input = options(), mesh = createPolynomialPlanetMesh({ ...input, sourceHeightAllowanceMeters: .005 });
  assert.equal(mesh.sourceHeightAllowanceMeters, .005);
  assert.ok(mesh.boundedPositionErrorMeters <= input.positionErrorMeters);
  assert.equal(mesh.boundedPositionErrorMeters, mesh.geometricErrorMeters + mesh.maxPackingErrorMeters + .005);
  for (const value of [input.positionErrorMeters, -1, NaN, Infinity])
    assert.throws(() => createPolynomialPlanetMesh({ ...input, sourceHeightAllowanceMeters: value }), /allowance/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetImageryUvs } from '../engine/terrain/planet-imagery-uv.mjs';

function fixture(longitudes, anchor = 179.9) {
  return { patch: { anchor: { lon: anchor }, mesh: {
    positions: Float64Array.from(longitudes.flatMap((lon, i) => [lon, 0, i])), indices: new Uint32Array([0,1,2]),
  }, localToWorld: p => p }, world: { worldToGeodetic: p => ({ lon: p.x, lat: p.z }) }, body: {} };
}
test('resident map vertices cross dateline continuously without stretching entire photo', () => {
  const uv = createPlanetImageryUvs(fixture([179.8, -179.9, 179.9]));
  assert.ok(uv[2] > 1, 'Sampler must repeat U');
  assert.ok(Math.abs(uv[2] - uv[0]) < .002);
  assert.equal(uv[1], .5); assert.equal(uv.length, 6);
});
test('ordinary prime meridian mapping and chart discontinuities are explicit', () => {
  const input = fixture([-1, 0, 1], 0), before = input.patch.mesh.positions.slice();
  const uv = createPlanetImageryUvs(input);
  assert.equal(uv[2], .5); assert.deepEqual(input.patch.mesh.positions, before);
  assert.throws(() => createPlanetImageryUvs(fixture([-170, 0, 170], 0)), /discontinuity/);
  input.patch.mesh.indices[0] = 99;
  assert.throws(() => createPlanetImageryUvs(input), /index/);
});

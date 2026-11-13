import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetImageryUvs } from '../engine/terrain/planet-imagery-uv.mjs';

function fixture(longitudes, anchor = 179.9) {
  return { patch: { frame:{origin:{x:0,y:0,z:0},east:{x:1,y:0,z:0},up:{x:0,y:1,z:0},south:{x:0,y:0,z:1}}, anchor: { lon: anchor }, mesh: {
    positions: Float64Array.from(longitudes.flatMap((lon, i) => [lon, 0, i])), indices: new Uint32Array([0,1,2]),
  }, localToWorld: p => p }, world: { worldToGeodetic: p => ({ lon: p.x, lat: p.z }) }, body: {center:{x:0,y:0,z:0}} };
}
test('resident map vertices cross dateline continuously without stretching entire photo', () => {
  const uv = createPlanetImageryUvs(fixture([179.8, -179.9, 179.9]));
  assert.ok(uv[2] > 1, 'Sampler must repeat U');
  assert.ok(Math.abs(uv[2] - uv[0]) < .002);
  assert.equal(uv[1], .5); assert.equal(uv.length, 6);
});

test('centimetre local offsets survive astronomical body translation before geodetic conversion', () => {
  const input=fixture([.01,.02,.03],0), center={x:1e16,y:1e16,z:-1e16}, seen=[];
  input.body.center=center;input.patch.frame.origin={...center};
  input.patch.localToWorld=()=>{throw Error('Absolute reconstruction loses local detail');};
  input.world.worldToGeodetic=(p,body)=>{seen.push(p.x);assert.deepEqual(body.center,{x:0,y:0,z:0});return{lon:p.x,lat:0};};
  createPlanetImageryUvs(input);assert.deepEqual(seen,[.01,.02,.03]);
});
test('ordinary prime meridian mapping and chart discontinuities are explicit', () => {
  const input = fixture([-1, 0, 1], 0), before = input.patch.mesh.positions.slice();
  const uv = createPlanetImageryUvs(input);
  assert.equal(uv[2], .5); assert.deepEqual(input.patch.mesh.positions, before);
  assert.throws(() => createPlanetImageryUvs(fixture([-170, 0, 170], 0)), /discontinuity/);
  input.patch.mesh.indices[0] = 99;
  assert.throws(() => createPlanetImageryUvs(input), /index/);
});

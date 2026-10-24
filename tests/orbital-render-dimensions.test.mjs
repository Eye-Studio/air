import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifyOrbitalRenderDimensions} from '../tools/orbital-render-dimensions.mjs';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const source={ringSource:read('engine/ring.js'),physicsSource:read('engine/physics/ring-shell.js'),shaderSource:read('shaders/webgpu/ray-intersections.js')};
test('rendered tube and every rib path agree with spawn and production Jolt dimensions',()=>{
  assert.deepEqual(verifyOrbitalRenderDimensions(source),{radius:125,diameter:250});
});
test('the former 25m renderer, shrunken ribs and outside classification regressions reject',()=>{
  const cases=[source.shaderSource.replace('return 125.0;','return 25.0;'),
    source.shaderSource.replace('let ra = orbitalRibCenterRadius();','let ra = orbitalRingTubeRadius() * 0.9;')];
  if(source.shaderSource.includes('fn insideOrbitalTube('))cases.push(source.shaderSource.replace(
    'return distToOrbitalCenterline(rel) < orbitalRingTubeRadius();','return distToOrbitalCenterline(rel) < orbitalRingTubeRadius() * 0.92;'));
  for(const shaderSource of cases){
    assert.notEqual(shaderSource,source.shaderSource);assert.throws(()=>verifyOrbitalRenderDimensions({...source,shaderSource}));
  }
});
test('production build invokes the dimension guard before emitting assets',()=>{
  const build=read('tools/build.mjs');assert.match(build,/await assertOrbitalRenderDimensions\(root\)/);
  assert.ok(build.indexOf('await assertOrbitalRenderDimensions(root)')<build.indexOf('await mkdir(dist'));
});

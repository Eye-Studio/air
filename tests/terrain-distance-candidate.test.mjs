import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {scalarTerrainQueries, functionText} from '../tools/candidates/terrain-distance.mjs';
import {buildBodyGeometryFixture} from '../tools/gravity-body-geometry-fixture.mjs';
import {buildTerrainDistanceFixture} from '../tools/terrain-distance-fixture.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {spawnSync} from 'node:child_process';

function source(globalRelief) {
  const context={window:{}};
  for(const file of ['global-relief','ray-intersections']) vm.runInNewContext(
    readFileSync(new URL(`../shaders/webgpu/${file}.js`,import.meta.url),'utf8'),context);
  return context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL({globalRelief});
}
for(const relief of [false,true]) test(`scalar terrain projection preserves roots and canonical normal path, global=${relief}`,()=>{
  const before=source(relief),after=scalarTerrainQueries(before);
  for(const name of ['intersectTerrainPatchLocalAt','intersectTerrainPatchAt','intersectTerrainPatch',
    'intersectGravityBodyHit','terrainIntersectTriangle','terrainExplicitRayMinT']) {
    assert.equal(functionText(after,name),functionText(before,name));
  }
  const local=functionText(after,'intersectTerrainPatchDistanceLocalAt');
  assert.doesNotMatch(local,/bestN|terrainTriangleNormalLocal/);
  const normalizedOriginal=functionText(before,'intersectTerrainPatchLocalAt')
    .replace('fn intersectTerrainPatchLocalAt(','fn intersectTerrainPatchDistanceLocalAt(')
    .replace('-> vec4f','-> f32').replaceAll('return vec4f(-1.0);','return -1.0;')
    .replace('  var bestN = vec3f(0.0, 1.0, 0.0);\n','')
    .replace(/^      bestN = terrainTriangleNormalLocal\([^\n]+\);\n/gm,'')
    .replace('return vec4f(bestT, bestN);','return bestT;');
  assert.equal(local,normalizedOriginal,'all root math/DDA traversal/tie/min/max gates unchanged');
  const occlusion=functionText(after,'gravityBodyOccluded');
  assert.match(occlusion,/let terrain = intersectTerrainPatchDistance\(/);
  assert.match(occlusion,/return terrain > terrainMinT;/);
  assert.throws(()=>scalarTerrainQueries(after),/already installed/);
  assert.throws(()=>scalarTerrainQueries(before.replace('bestT = t0;','bestT = t0;\n      bestN = terrainTriangleNormalLocal(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z);')),/anchor changed/);
});
test('candidate is isolated from ordinary shared source',()=>{
  for(const relief of [false,true]) assert.doesNotMatch(source(relief),/fn intersectTerrainPatchDistance\(/);
  assert.ok(buildBodyGeometryFixture().code.includes('fn intersectTerrainPatch('));
});
test('real-geometry numeric fixture retains an independent canonical root path',()=>{
  const fixture=buildTerrainDistanceFixture();
  assert.match(fixture.code,/let reference=bitcast<u32>\(referenceGravityBodyDistanceHit/);
  assert.match(functionText(fixture.code,'referenceGravityBodyDistanceHit'),/let terrain = intersectTerrainPatch\(/);
  assert.match(functionText(fixture.code,'intersectGravityBodyDistanceHit'),/let terrain = vec4f\(intersectTerrainPatchDistance\(/);
  assert.match(functionText(fixture.code,'referenceGravityBodyOccluded'),/let terrain = intersectTerrainPatch\(/);
  assert.match(fixture.code,/1234u\+2u\*u32\(blockedRef\)\+u32\(blockedNext\)/);
  assert.equal(fixture.scenarios.length,14);
  assert.equal(fixture.cases.length,884);
});
test('actual Naga validates numeric and dry/wet clear/global production consumers',{
  skip:!process.env.AIR_WGSL_VALIDATOR,
},async()=>{
  const {ray,manifest}=await loadRayTransport('glass'),original=ray.createRayIntersectionsWGSL;
  const codes=[['numeric',buildTerrainDistanceFixture().code]];
  try{
    ray.createRayIntersectionsWGSL=options=>scalarTerrainQueries(original(options));
    for(const globalRelief of [false,true])for(const primaryWater of [false,true])
      for(const family of ['glass','direct','specular']) codes.push([
        `${family}/global=${globalRelief}/wet=${primaryWater}`,
        manifest.buildRayPassWGSL(ray,family,{maxSpheres:32,worldGeometry:true,globalRelief,primaryWater,cloudTransport:false}),
      ]);
  }finally{ray.createRayIntersectionsWGSL=original;}
  for(const [name,code]of codes){
    const result=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(result.error);
    assert.equal(result.status,0,`${name}: ${result.stdout}${result.stderr}`);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {installLocalTerrainCover} from '../tools/candidates/local-terrain-cover.mjs';
import {functionText} from '../tools/candidates/terrain-distance.mjs';
import {buildLocalCoverFixture} from '../tools/local-terrain-cover-fixture.mjs';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';

function source(globalRelief){
 const context={window:{}};
 for(const file of ['global-relief','ray-intersections'])vm.runInNewContext(readFileSync(
  new URL(`../shaders/webgpu/${file}.js`,import.meta.url),'utf8'),context);
 return context.window.EngineShaderChunks.webgpuRay.createRayIntersectionsWGSL({globalRelief});
}
for(const global of [false,true])test(`local-cover preserves canonical fallback and masks, global=${global}`,()=>{
 const before=source(global),after=installLocalTerrainCover(before);
 for(const name of ['intersectTerrainPatch','intersectTerrainPatchLocalAt','gravityBodySphereRootMasked','gravityBodyOccluded'])
  assert.equal(functionText(before,name),functionText(after,name));
 for(const name of ['intersectGravityBodyHit',...(global?['intersectGravityBodyDistanceHit']:[])]){
  const old=functionText(before,name),next=functionText(after,name);
  const query='  let terrainMinT = terrainExplicitRayMinT(ro);\n  let terrain = intersectTerrainPatch(ro, rd, terrainMinT, 1.0e12);\n';
  const guard='  if (uGravityBodyRadius() < 0.5) { return out; }\n';
  const block=`  if (terrain.x > terrainMinT && terrainCoversBodyInterval(ro, rd, terrain.x)) {
    out.t = terrain.x;
    out.isTerrain = 1.0;
    out.normal = terrain.yzw;
    return out;
  }
`;
  assert.equal(next,old.replace(query,'').replace(guard,guard+query+block));
 }
 const cert=functionText(after,'terrainCoversBodyInterval');
 assert.match(cert,/sceneToTerrainLocalAt\(base, first\)/);
 assert.match(cert,/sceneToTerrainLocalAt\(base, last\)/);
 assert.match(cert,/min\(a\.xz, b\.xz\) > lo \+ margin/);
 assert.match(cert,/max\(a\.xz, b\.xz\) < hi - margin/);
 assert.match(cert,/dot\(first - uBodyCenter\(\), up\) > hemisphereMargin/);
 assert.match(cert,/dot\(last - uBodyCenter\(\), up\) > hemisphereMargin/);
 assert.throws(()=>installLocalTerrainCover(after),/already installed/);
 assert.throws(()=>installLocalTerrainCover(before.replaceAll('let terrainMinT = terrainExplicitRayMinT(ro);','let terrainMinT = 0.0;')),/policy changed/);
});
test('numerical oracle preserves the canonical reference and counts actual searches',()=>{
 const {code,cases,scenarios}=buildLocalCoverFixture();
 assert.equal(cases.length,884);assert.equal(scenarios.length,14);
 assert.doesNotMatch(functionText(code,'referenceGravityBodyDistanceHit'),/terrainCoversBodyInterval/);
 assert.match(functionText(code,'intersectGravityBodyDistanceHit'),/terrainCoversBodyInterval/);
 assert.match(functionText(code,'intersectGravityBodyShellRange'),/bodySearches\+\+/);
 assert.match(code,/results\[2u\*id\.x\+1u\]=vec4u\(originalSearches,candidateSearches,4321u,id\.x\+1u\)/);
});
test('actual Naga validates the complete numeric certificate fixture',{
 skip:!process.env.AIR_WGSL_VALIDATOR,
},()=>{
 const result=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:buildLocalCoverFixture().code,
  encoding:'utf8',windowsHide:true,timeout:30000});
 assert.ifError(result.error);assert.equal(result.status,0,result.stdout+result.stderr);
});
test('adversarial packets include rotated bases, wrong hemisphere, disjoint patches and boundary/large rays',()=>{
 const fixture=buildLocalCoverFixture({adversarial:true});
 assert.equal(fixture.scenarios.length,20);assert.equal(fixture.cases.length,908);
 for(const suffix of ['-rotated','-opposite-hemisphere','-gap'])
  assert.equal(fixture.scenarios.filter(x=>x.label.endsWith(suffix)).length,2);
 assert.ok(fixture.cases.some(x=>x[0]===1e9));
 assert.ok(fixture.cases.some(x=>x[0]===64.0001));
});
test('actual shared production consumers validate with local-cover selection',{
 skip:!process.env.AIR_WGSL_VALIDATOR,
},async()=>{
 const {ray,manifest}=await loadRayTransport('glass'),original=ray.createRayIntersectionsWGSL;
 try{
  ray.createRayIntersectionsWGSL=options=>installLocalTerrainCover(original(options));
  for(const globalRelief of [false,true])for(const primaryWater of [false,true])
   for(const family of ['glass','direct','specular']){
    const code=manifest.buildRayPassWGSL(ray,family,{maxSpheres:32,worldGeometry:true,
     globalRelief,primaryWater,cloudTransport:false});
    const result=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:code,encoding:'utf8',windowsHide:true,timeout:30000});
    assert.ifError(result.error);assert.equal(result.status,0,`${family}/${globalRelief}/${primaryWater}: ${result.stdout}${result.stderr}`);
   }
 }finally{ray.createRayIntersectionsWGSL=original;}
});

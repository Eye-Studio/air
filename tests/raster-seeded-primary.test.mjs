import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import vm from 'node:vm';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {withRasterSeededPrimary} from '../shaders/webgpu/raster-seeded-primary.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
const transport=await loadRayTransport('glass'),window={};
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const selector=window.EngineWgslModuleSelector;
const canonical=transport.manifest.buildRayPassWGSL(transport.ray,'trace',{maxSpheres:32,worldGeometry:true,globalRelief:true,
  orbitalGeometry:false,primaryWater:false,dryWaterSource:true,cloudTransport:false,lineLighting:false,pruneStageFunctions:false});
const candidate=withRasterSeededPrimary(canonical,selector.functionRange);
test('opt-in seeded primary leaves all canonical source and secondary functions untouched',()=>{
  assert.ok(candidate.startsWith(canonical+'\n'));
  for(const name of ['traceScene','traceSceneResult','traceOpaqueSceneResult','intersectGravityBodyHit','intersectGlobalReliefDistance'])
    assert.equal(selector.functionRange(candidate,name).text,selector.functionRange(canonical,name).text);
  const original=selector.functionRange(canonical,'traceOpaqueSceneResult').text;
  const clone=selector.functionRange(candidate,'traceOpaqueSceneSeededResult').text;
  const start=original.indexOf('  for (var i = 0; i < sphereCount();'),end=original.indexOf('  let bodyHit = intersectGravityBodyHit');
  assert.ok(clone.includes(original.slice(start,end)),'Every object/light/character query remains byte-identical');
  assert.ok(!clone.includes('intersectGravityBodyHit('));
  assert.match(candidate,/if\(!seedAdmitted\|\|!rasterSeedValid\(seed\)\)/);
});
test('water, already transformed and source drift reject rather than silently patching',()=>{
  assert.throws(()=>withRasterSeededPrimary(candidate,selector.functionRange),/Fresh/);
  assert.throws(()=>withRasterSeededPrimary(canonical.replace('  let bodyHit = intersectGravityBodyHit(ro, rd);','  let bodyHit = otherBody(ro, rd);'),selector.functionRange),/anchor/);
  const water=transport.manifest.buildRayPassWGSL(transport.ray,'trace',{maxSpheres:32,worldGeometry:true,globalRelief:true,primaryWater:true,pruneStageFunctions:false});
  assert.throws(()=>withRasterSeededPrimary(water,selector.functionRange),/Dry/);
  const orbit=transport.manifest.buildRayPassWGSL(transport.ray,'trace',{maxSpheres:32,worldGeometry:true,globalRelief:true,
    primaryWater:false,dryWaterSource:true,orbitalGeometry:true,pruneStageFunctions:false});
  assert.throws(()=>withRasterSeededPrimary(orbit,selector.functionRange),/nonorbital/);
});
const executed=selector.selectStageModuleSource(candidate+`
@group(2) @binding(30) var<storage,read_write> qaSeedResult:array<vec4f>;
@compute @workgroup_size(1) fn qaSeedPrimary(){
 var seed=makeHit();seed.t=100.0;seed.normal=vec3f(0.0,1.0,0.0);seed.color=vec3f(0.2);seed.roughness=0.8;seed.isGravityBody=1.0;
 let hit=traceCoveredPrimaryWithTerrainSeed(uCamPos(),vec3f(0.0,0.0,1.0),seed,true).hit;
 qaSeedResult[0]=vec4f(hit.t,hit.isGravityBody,hit.isCharacter,hit.sphereId);
}`,'qaSeedPrimary');
const validator=process.env.AIR_WGSL_VALIDATOR??fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
test('selected covered stage has no canonical planet query or secondary trace dependency',()=>{
  assert.ok(!executed.includes('fn intersectGravityBodyHit('));assert.ok(!executed.includes('fn intersectGlobalReliefDistance('));
  assert.ok(!executed.includes('fn traceScene('));assert.match(executed,/fn traceCharacter\(/);
});
test('actual canonical scene plus seeded primary compiles in Naga',{skip:!existsSync(validator)},()=>{
  const r=spawnSync(validator,[],{input:executed,encoding:'utf8',windowsHide:true,timeout:30000});assert.ifError(r.error);assert.equal(r.status,0,r.stderr||r.stdout);
});

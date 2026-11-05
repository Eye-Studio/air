import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createTerrainPrimaryConsumerWGSL} from '../shaders/webgpu/terrain-primary-consumer.mjs';
const transport=await loadRayTransport('specular'),selector=transport.window.EngineWgslModuleSelector;
const source=transport.manifest.buildRayPassWGSL(transport.ray,'trace',{maxSpheres:32,globalRelief:true,worldGeometry:true});
const candidate=createTerrainPrimaryConsumerWGSL(source,selector);
test('primary specialization changes only local query admission while global/body/material/object/water logic stays canonical',()=>{
  const extract=(s,name)=>selector.functionRange(s,name).text;
  const body=extract(candidate,'terrainPrimaryGravityBodyHit');
  assert.match(body,/let relief = intersectGlobalRelief\(ro, rd, 0\.01, 1\.0e12\)/);
  assert.match(body,/gravityBodySphereRootMasked\(ro, rd, relief.x\)/);
  assert.match(body,/terrain = intersectTerrainPatch\(ro, rd, terrainMinT, 1\.0e12\)/);
  const opaque=extract(source,'traceOpaqueSceneResult').replace('fn traceOpaqueSceneResult(ro: vec3f, rd: vec3f, skipRing: f32)',
    'fn terrainPrimaryOpaqueResult(ro: vec3f, rd: vec3f, skipRing: f32, terrainHint: vec4f)')
    .replace('intersectGravityBodyHit(ro, rd)','terrainPrimaryGravityBodyHit(ro, rd, terrainHint)');
  assert.equal(extract(candidate,'terrainPrimaryOpaqueResult'),opaque);
  const scene=extract(candidate,'terrainPrimarySceneResult');
  assert.match(scene,/return SceneTraceResult\(hit, opaque.bodyDistance\)/);
  assert.match(scene,/water.x > 0.0 && \(hit.t < 0.0 \|\| water.x < hit.t\)/);
  assert.doesNotMatch(candidate,/var<private>/);
  assert.equal((candidate.match(/fn traceMain\(/g)||[]).length,1);
  assert.throws(()=>createTerrainPrimaryConsumerWGSL(source.replace('let terrain = intersectTerrainPatch','var terrain = intersectTerrainPatch'),selector),/drift/);
  assert.throws(()=>createTerrainPrimaryConsumerWGSL(source+'\n@group(2) @binding(0) var old: texture_2d<f32>;',selector));
});
test('complete real-layout primary consumer WGSL validates through Naga',{
  skip:!process.env.AIR_WGSL_VALIDATOR||!existsSync(process.env.AIR_WGSL_VALIDATOR)},()=>{
  const result=spawnSync(process.env.AIR_WGSL_VALIDATOR,[],{input:candidate,encoding:'utf8',timeout:30000,windowsHide:true});
  assert.equal(result.status,0,result.stdout+result.stderr);
});

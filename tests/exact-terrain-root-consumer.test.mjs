import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {loadConformingDepthRootWitnessFixture} from '../tools/helpers/conforming-depth-root-witness.mjs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createExactTerrainRootConsumer} from '../shaders/webgpu/exact-terrain-root-consumer.mjs';

const f=loadConformingDepthRootWitnessFixture(),h=await loadRayTransport('direct');
const selector=h.window.EngineWgslModuleSelector,consumer=createExactTerrainRootConsumer(f.source,selector);
const uniforms=Float32Array.from({length:124},(_,i)=>f.uniform.readFloatLE(i*4));
const context={uniforms,width:512,height:320,viewport:[0,0,512,320],epoch:1};
test('warm consumer retains current scene/material work but removes original terrain marching loop',()=>{
  assert.match(consumer.code,/traceScene\(camPos, rd\)/);assert.match(consumer.code,/storePrimaryHit\(pixel, hit\)/);
  assert.match(consumer.code,/globalReliefNormal/);
  assert.doesNotMatch(consumer.code,/fn seedReliefRoot|fn advanceReliefRoot|let stepLimit|var retryConservative/);
  assert.match(consumer.code,/if\(!exactTerrainLoad\(pixel,dims\)\)\{return;\}/);
  assert.match(consumer.code,/entry.y!=2u\|\|entry.x!=0xbf800000u/);
  assert.match(consumer.code,/entry.y==1u/);assert.doesNotMatch(consumer.code,/entry.y==0u/);
});
test('metadata preserves source-derived raw bits and validates extent/viewport/epoch',()=>{
  assert.equal(consumer.metadataBytes,144);const a=consumer.packMetadata(context);
  assert.deepEqual(Array.from(a.slice(0,8)),[512,320,1,1,0,0,512,320]);
  assert.deepEqual(a.slice(8,33),consumer.projection.pack(uniforms));
  for(const bad of [{epoch:0},{epoch:2**32},{width:0},{width:4097},{viewport:[-0,0,512,320]},{viewport:[0,0,513,320]}])assert.throws(()=>consumer.packMetadata({...context,...bad}));
  assert.throws(()=>createExactTerrainRootConsumer(f.source+'\n@group(2) @binding(0) var t:texture_2d<f32>;',selector));
});
test('Naga validates the actual-source consumer without running GPU',t=>{
  const validator=fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe',import.meta.url));
  if(!existsSync(validator)){t.skip('Existing Naga unavailable');return;}
  const r=spawnSync(validator,[],{input:consumer.code,encoding:'utf8',timeout:30000,windowsHide:true});
  assert.ifError(r.error);assert.equal(r.status,0,r.stdout+r.stderr);
});

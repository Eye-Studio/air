import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';
import {createLocalFogLightingWGSL} from '../shaders/webgpu/local-fog-lighting.mjs';
import {createWebGPULocalFog} from '../rhi/webgpu-local-fog.mjs';
import {restoreUnpreparedFogHost,restoreUnpreparedFogSource} from './helpers/prepared-fog-revision.mjs';

test('shared fog candidate caches the view path without reducing scattering samples or shadow queries',()=>{
 for(const shadows of [false,true]){
  const options={staticSunShadows:shadows,cascadedSunShadows:shadows};
  const baseline=createLocalFogComposeWGSL(options),prepared=createLocalFogComposeWGSL({...options,preparedView:true});
  assert.doesNotMatch(baseline,/LocalFogRay/);
  assert.match(prepared,/let fogRay=prepareLocalFogRay/);
  assert.match(prepared,/let next=exp\(-localFogPreparedDepth\(viewRay,b\)\)/);
  assert.match(prepared,/localFogSegment\(o,d,begin,a,core\)\+\(b-a\)\+localFogSegment\(o,d,b,end,core\)/);
  assert.match(prepared,/for\(var i=0u;i<8u;i\+\+\)/);
  assert.match(prepared,/frame.source.rgb\*\(1.0-transmission\)\+scatter,color.a/);
  if(shadows)assert.match(prepared,/\*staticSunVisibility\(sample\)/);
  assert.equal((prepared.match(/@group\(/g)||[]).length,(baseline.match(/@group\(/g)||[]).length);
 }
 for(const factory of [createLocalFogComposeWGSL,createLocalFogLightingWGSL])assert.throws(()=>factory({preparedView:1}),/capability/);
});

test('browser opts into the prepared shader generator',()=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 assert.match(read('rhi/webgpu.js'),/EngineLocalFog.create\(device,\{staticSunShadows,cascadedSunShadows,preparedView:true\}\)/);
});

test('native fog consumer opts into the same generator when that host supports fog',t=>{
 const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
 const assembly=read('native/tools/assemble-shaders.mjs');
 if(!assembly.includes('createLocalFogComposeWGSL')){t.skip('This checkout has no native local fog consumer');return;}
 assert.match(assembly,/createLocalFogComposeWGSL\(\{preparedView:true\}\)/);
 assert.match(read('native/build.rs'),/"\.\.\/shaders\/webgpu\/local-fog-ray.mjs"/);
});

test('real fog host compiles the selected source without changing resources',async()=>{
 Object.assign(globalThis,{GPUShaderStage:{COMPUTE:4}});
 const sources=[],layouts=[];
 const device={createShaderModule:({code})=>(sources.push(code),{getCompilationInfo:async()=>({messages:[]})}),
  createBindGroupLayout:d=>(layouts.push(d),d),createPipelineLayout:d=>d,
  createComputePipelineAsync:async d=>({getBindGroupLayout:i=>d.layout.bindGroupLayouts[i]}),queue:{onSubmittedWorkDone:async()=>{}}};
 const a=await createWebGPULocalFog(device),b=await createWebGPULocalFog(device,{preparedView:true});
 assert.equal(sources[0],createLocalFogComposeWGSL());assert.equal(sources[1],createLocalFogComposeWGSL({preparedView:true}));
 assert.deepEqual(layouts[0],layouts[1]);await a.dispose();await b.dispose();
 await assert.rejects(createWebGPULocalFog(device,{preparedView:null}),/capability/);
});

test('historical fog reversal is exact and rejects source/host drift',()=>{
 const host=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
 assert.doesNotMatch(restoreUnpreparedFogHost(host),/preparedView/);
 assert.throws(()=>restoreUnpreparedFogHost(host.replace('preparedView:true','preparedView:false')),/Unreviewed/);
 assert.throws(()=>restoreUnpreparedFogHost(host+'\npreparedView;'),/remainder/);
 const source=createLocalFogComposeWGSL({preparedView:true});
 assert.equal(restoreUnpreparedFogSource(source),createLocalFogComposeWGSL());
 assert.throws(()=>restoreUnpreparedFogSource(source+'\n// drift'),/exact default/);
});

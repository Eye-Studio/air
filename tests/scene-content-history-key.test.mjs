import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createSceneContentFingerprint,packSolarHistoryFingerprint} from '../rhi/atmosphere-solar-history-dispatch.mjs';
import vm from 'node:vm';
import {createSolarCycleLifecycle} from '../engine/render/solar-cycle-lifecycle.mjs';
test('content subkeys separate owners/generations and snapshot caller bytes',()=>{
 let generation=1,ready=true,enables=0;
 const scene={enableContentTracking(){enables++;},getContentIdentity:()=>ready?{generation}:null};
 const a=createSceneContentFingerprint(scene),b=createSceneContentFingerprint(scene),key=new Uint8Array([1,2]);
 const first=a.pack(key);assert.equal(enables,2);assert.deepEqual(first,a.pack(key));assert.notDeepEqual(first,b.pack(key));
 key[0]=9;assert.equal(first[24],1);assert.notDeepEqual(first,a.pack(key));key[0]=1;
 generation++;assert.notDeepEqual(first,a.pack(key));
 const u=new Float32Array(124),combined=packSolarHistoryFingerprint(a.pack(key),u);u[0]=1;
 assert.notDeepEqual(combined,packSolarHistoryFingerprint(a.pack(key),u));
 ready=false;assert.throws(()=>a.pack(key),/unavailable/);ready=true;generation=NaN;assert.throws(()=>a.pack(key),/unavailable/);
 assert.throws(()=>a.pack(new Uint8Array(0)),/identity bytes/);
});
test('RHI constructs the subkey rather than accepting caller substitution',()=>{
 const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
 const start=source.indexOf('      createAtmosphereSolarHistoryPass('),end=source.indexOf('      uploadPrimaryMesh(',start);
 const method=source.slice(start,end).trim().replace(/,$/,'');
 const sceneBuffers={},created=[],packed={pack(){}};
 const window={EngineAtmosphereSolarHistory:{createSceneContentFingerprint(owner,options){assert.equal(owner,sceneBuffers);created.push(options);return packed;}}};
 const api=new Function('window','sceneBuffers',`const disposed=false,proPipelines={createAtmosphereSolarHistoryPass:o=>o};return {${method}};`)(window,sceneBuffers);
 assert.equal(api.createAtmosphereSolarHistoryPass().sceneContent,null);assert.equal(created.length,0);
 const options=api.createAtmosphereSolarHistoryPass({trackSceneContent:true,sceneContentMaxBytes:4096,width:8});
 assert.equal(options.sceneContent,packed);assert.equal(options.width,8);assert.deepEqual(created,[{maxBytes:4096}]);
 assert.throws(()=>api.createAtmosphereSolarHistoryPass({sceneContent:packed}),/RHI-owned/);
 assert.throws(()=>api.createAtmosphereSolarHistoryPass({trackSceneContent:1}),/RHI-owned/);
});
test('tracked draw refuses known external primary and GPU producers',()=>{
 const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
 const start=source.indexOf('        if(atmosphereSolarHistory?.owner?.tracksSceneContent');
 const end=source.indexOf('        if (primarySurfaces.length',start);assert.ok(start>0&&end>start);
 const guard=new Function('atmosphereSolarHistory','primarySurfaces','primarySurfaceEncoder','frame','refitPass','refitEnabled',source.slice(start,end));
 const owner={owner:{tracksSceneContent:true}};assert.doesNotThrow(()=>guard(owner,[],null,{},null,false));
 for(const [draws,encoder,frame,refit,enabled]of [[[{}],null,{},null,false],[[],()=>{}, {},null,false],
  [[],null,{rasterCharacterPending:true},null,false],[[],null,{rasterRigidPending:true},null,false],[[],null,{}, {},true]])
  assert.throws(()=>guard(owner,draws,encoder,frame,refit,enabled),/untracked primary/);
 assert.doesNotThrow(()=>guard(null,[{}],()=>{},{rasterCharacterPending:true},{},true));
});
test('actual scene uploads invalidate a completed history cycle while identical uploads retain it',()=>{
 const window={EngineTerrainGpuPacket:{CAPACITY_BYTES:64,pack(){},packDisabled:()=>new Float32Array(16),
  createUploadState:()=>({update(){},stats(){return {};}})},
  EngineWaterGpuPacket:{CAPACITY_BYTES:128,packDisabled:()=>new Float32Array(32),pack(){throw Error('Unexpected water');}}};
 vm.runInNewContext(readFileSync(new URL('../rhi/webgpu-scene-buffers.js',import.meta.url),'utf8'),
  {window,Float32Array,GPUBufferUsage:{STORAGE:128,COPY_DST:8}});
 let fail=false;
 const owner=window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers({createBuffer:d=>({...d,destroy(){}}),
  queue:{writeBuffer(){if(fail){fail=false;throw Error('partial upload');}}}},{maxSpheres:1});
 try{
  const content=createSceneContentFingerprint(owner),cycle=createSolarCycleLifecycle(),uniforms=new Float32Array(124);
  const scene={sphereCount:1,centers:new Float32Array(3),radii:new Float32Array([1]),colors:new Float32Array([1,1,1]),
   refls:new Float32Array(1),roughs:new Float32Array(1),emissions:new Float32Array(1)};
  const key=()=>packSolarHistoryFingerprint(content.pack(new Uint8Array([1])),uniforms);
  assert.throws(key,/unavailable/);
  for(let phase=0;phase<12;phase++){
   owner.setScene({},scene);const token=cycle.prepare(key());assert.equal(token.phase,phase);assert.equal(token.reuse,false);cycle.commit(token);
  }
  owner.setScene({},scene);let token=cycle.prepare(key());assert.equal(token.reuse,true);cycle.commit(token);
  scene.centers[0]=5;owner.setScene({},scene);token=cycle.prepare(key());assert.equal(token.reset,true);assert.equal(token.reuse,false);cycle.commit(token);
  fail=true;assert.throws(()=>owner.setScene({},scene),/partial upload/);assert.throws(key,/unavailable/);
  owner.setScene({},scene);token=cycle.prepare(key());assert.equal(token.reset,true);cycle.commit(token);
  owner.getCharacterShadowRefitOutput();assert.throws(key,/unavailable/);
 }finally{owner.dispose();}
});

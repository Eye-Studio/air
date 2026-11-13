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
test('owned target replacement and resize invalidate content keys without scene mutation',()=>{
 const scene={enableContentTracking(){},getContentIdentity:()=>({generation:1})};
 let target={generation:1,width:512,height:320};
 const content=createSceneContentFingerprint(scene,{getTargetIdentity:()=>target});
 const key=new Uint8Array([7]),initial=content.pack(key);
 assert.equal(initial.length,49);assert.equal(new DataView(initial.buffer).getUint32(0,true),0x53434e32);
 assert.deepEqual(initial,content.pack(key));
 for(const next of [{generation:2,width:512,height:320},{generation:1,width:513,height:320},{generation:1,width:512,height:321}]){
  target=next;assert.notDeepEqual(initial,content.pack(key));
 }
 for(const next of [null,{generation:NaN,width:512,height:320},{generation:1,width:0,height:320},
  {generation:1,width:512,height:1.5}]){
  target=next;assert.throws(()=>content.pack(key),/target identity unavailable/);
 }
 assert.equal(new DataView(initial.buffer).getFloat64(24,true),1);
});

test('owned texture epochs invalidate keys and unavailable texture state refuses history',()=>{
 const scene={enableContentTracking(){},getContentIdentity:()=>({generation:1})};
 let texture={generation:0};
 const key=createSceneContentFingerprint(scene,{getTargetIdentity:()=>({generation:1,width:8,height:6}),getTextureIdentity:()=>texture});
 const caller=new Uint8Array([1,2]),first=key.pack(caller);
 assert.equal(key.isReady(),true);
 assert.equal(first.length,58);assert.equal(new DataView(first.buffer).getUint32(0,true),0x53434e33);
 assert.equal(first[56],1);assert.equal(new DataView(first.buffer).getFloat64(48,true),0);
 assert.deepEqual(key.pack(caller),first);texture={generation:1};assert.notDeepEqual(key.pack(caller),first);
 for(const state of [null,{generation:NaN},{generation:-1},{generation:1.5}]){
  texture=state;if(state===null)assert.equal(key.isReady(),false);
  assert.throws(()=>key.pack(caller),/texture identity unavailable/);
 }
 assert.throws(()=>createSceneContentFingerprint(scene,{getTextureIdentity:()=>({generation:0})}),/owned target identity/);
});

test('RHI constructs the subkey rather than accepting caller substitution',()=>{
 const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
 const start=source.indexOf('      createAtmosphereSolarHistoryPass('),end=source.indexOf('      uploadPrimaryMesh(',start);
 const method=source.slice(start,end).trim().replace(/,$/,'');
 const sceneBuffers={},created=[],packed={pack(){}};
 const window={EngineAtmosphereSolarHistory:{createSceneContentFingerprint(owner,options){assert.equal(owner,sceneBuffers);created.push(options);return packed;}}};
 const targets={state:{generation:3,targetWidth:8,targetHeight:6}};
 const sceneTextures={getResourceIdentity:()=>({generation:7})};
 const api=new Function('window','sceneBuffers','targets','sceneTextures',`const disposed=false,proPipelines={createAtmosphereSolarHistoryPass:o=>o};let solarSubmission=null;const managedSolarOwners=new Set();return {${method}};`)(window,sceneBuffers,targets,sceneTextures);
 assert.equal(api.createAtmosphereSolarHistoryPass().sceneContent,null);assert.equal(created.length,0);
 const options=api.createAtmosphereSolarHistoryPass({trackSceneContent:true,sceneContentMaxBytes:4096,width:8});
 assert.equal(options.sceneContent,packed);assert.equal(options.width,8);assert.equal(created.length,1);assert.equal(created[0].maxBytes,4096);
 assert.deepEqual(created[0].getTargetIdentity(),{generation:3,width:8,height:6});
 targets.state.generation++;assert.equal(created[0].getTargetIdentity().generation,4);
 assert.deepEqual(created[0].getTextureIdentity(),{generation:7});
 assert.throws(()=>api.createAtmosphereSolarHistoryPass({sceneContent:packed}),/RHI-owned/);
 assert.throws(()=>api.createAtmosphereSolarHistoryPass({trackSceneContent:1}),/RHI-owned/);
 assert.throws(()=>api.createAtmosphereSolarHistoryPass({manageSubmission:true}),/requires tracked/);
 assert.throws(()=>api.createAtmosphereSolarHistoryPass({manageSubmission:1}),/requires tracked/);
});
test('tracked draw refuses known external primary and GPU producers',()=>{
 const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
 const start=source.indexOf('        if(atmosphereSolarHistory?.owner?.tracksSceneContent');
 const end=source.indexOf('        if(atmosphereSolarHistory&&managedSolarOwners',start);assert.ok(start>0&&end>start);
 const guard=new Function('atmosphereSolarHistory','primarySurfaces','primarySurfaceEncoder','frame','refitPass','refitEnabled',source.slice(start,end));
 const owner={owner:{tracksSceneContent:true}};assert.doesNotThrow(()=>guard(owner,[],null,{},null,false));
 for(const [draws,encoder,frame,refit,enabled]of [[[{}],null,{},null,false],[[],()=>{}, {},null,false],[[],null,{}, {},true]])
  assert.throws(()=>guard(owner,draws,encoder,frame,refit,enabled),/untracked primary/);
 for(const frame of [{rasterCharacterPending:true},{rasterRigidPending:true}])assert.doesNotThrow(()=>guard(owner,[],null,frame,null,false));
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

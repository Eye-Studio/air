import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {buildPointSkyQueryGraph} from '../shaders/webgpu/point-sky-query-graph.mjs';
import {createPointSkyGeometryProgram,describePointSkyGeometry,samePointSkyGeometry} from '../engine/render/point-sky-geometry-key.mjs';
const source=readFileSync(new URL('../rhi/webgpu-scene-buffers.js',import.meta.url),'utf8');
function fixture(){
  let attempts=0,failAt=-1;const writes=[],window={};
  const producer=atlas=>{let last=null;return {stats:()=>({}),update(patch,origin,revision,write){
    const key=JSON.stringify([patch,origin,revision]);if(last===key)return;
    if(patch!=null){write(new Float32Array([revision,1,2,3]),0);if(atlas)write(new Float32Array([revision,4]),16);}last=key;
  }};};
  window.EngineTerrainGpuPacket={CAPACITY_BYTES:64,pack(){},packDisabled:()=>new Float32Array(16),
    createUploadState:()=>producer(false),createCollectionUploadState:()=>producer(true)};
  window.EngineWaterGpuPacket={CAPACITY_BYTES:128,pack(){throw Error('Unexpected water');},packDisabled:()=>new Float32Array(32)};
  vm.runInNewContext(source,{window,Float32Array,GPUBufferUsage:{STORAGE:1,COPY_DST:2}});
  const device={createBuffer:spec=>({...spec,destroyed:0,destroy(){this.destroyed++;}}),queue:{writeBuffer(buffer,offset,data){
    if(buffer.label==='terrain-patch'&&++attempts===failAt)throw Error('injected terrain failure');writes.push({buffer,offset,data:data.slice()});
  }}};
  const owner=window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,{maxSpheres:1});
  const scene={sphereCount:0,terrainPatch:{id:1},terrainRevision:1,renderOrigin:{x:0,y:0,z:0}};
  return {owner,writes,update:extra=>owner.setScene({}, {...scene,...extra}),failTerrainIn:n=>{failAt=attempts+n;}};
}
test('uploader snapshots are immutable, allocation-stable and unaffected by unrelated updates',()=>{
  const f=fixture(),initial=f.owner.getGeometrySnapshot();assert.equal(initial,f.owner.getGeometrySnapshot());
  for(const object of [initial,initial.terrain,initial.relief,initial.terrain.epoch,initial.relief.epoch])assert.ok(Object.isFrozen(object));
  assert.equal(Object.getPrototypeOf(initial.terrain.epoch),null);
  f.update();const uploaded=f.owner.getGeometrySnapshot();assert.notEqual(uploaded.terrain.epoch,initial.terrain.epoch);
  assert.equal(uploaded.relief.epoch,initial.relief.epoch);assert.equal(uploaded.terrain.buffer,initial.terrain.buffer);
  f.update({sunIntensity:72});assert.equal(f.owner.getGeometrySnapshot(),uploaded);
  f.update({terrainRevision:2});assert.notEqual(f.owner.getGeometrySnapshot().terrain.epoch,uploaded.terrain.epoch);
  f.owner.dispose();assert.throws(()=>f.owner.getGeometrySnapshot(),/disposed/);
});
test('single/atlas writes, offsets and partial failures invalidate the active generation',()=>{
  const f=fixture();f.update();let previous=f.owner.getGeometrySnapshot();f.update({terrainPatches:[{id:1},{id:2}]});
  let snapshot=f.owner.getGeometrySnapshot();assert.notEqual(snapshot.terrain.epoch,previous.terrain.epoch);
  assert.deepEqual(f.writes.filter(w=>w.buffer===snapshot.terrain.buffer).slice(-2).map(w=>w.offset),[0,16]);
  f.update({terrainPatches:[{id:1},{id:2}]});assert.equal(f.owner.getGeometrySnapshot(),snapshot);
  f.failTerrainIn(2);assert.throws(()=>f.update({terrainPatches:[{id:3}],terrainRevision:2}),/terrain failure/);
  previous=f.owner.getGeometrySnapshot();assert.notEqual(previous.terrain.epoch,snapshot.terrain.epoch);
  f.update({terrainPatches:[{id:3}],terrainRevision:2});snapshot=f.owner.getGeometrySnapshot();assert.notEqual(snapshot.terrain.epoch,previous.terrain.epoch);
  f.update();assert.notEqual(f.owner.getGeometrySnapshot().terrain.epoch,snapshot.terrain.epoch);f.owner.dispose();
});
test('actual upload epochs feed the exact point-sky identity',async()=>{
  const f=fixture(),h=await loadRayTransport('glass'),selector=h.window.EngineWgslModuleSelector;
  const canonical=h.manifest.buildRayPassWGSL(h.ray,'indirect',{maxSpheres:1,worldGeometry:true,globalRelief:true,
    primaryWater:false,orbitalGeometry:false,cloudTransport:false,pruneStageFunctions:false});
  const graph=buildPointSkyQueryGraph({canonical,selector,sceneLayout:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:512}},
    ...[16,18].map(binding=>({binding,visibility:4,buffer:{type:'read-only-storage',minBindingSize:512}}))]});
  const program=createPointSkyGeometryProgram({firstGather:graph.stages[0],firstRoot:graph.stages[1],maskStageComments:selector.maskStageComments});
  const frame=new Float32Array(128),config=new Float32Array(16),origin=new Float64Array(3);
  const identity=()=>{const s=f.owner.getGeometrySnapshot();return describePointSkyGeometry({program,frame,config,renderOrigin:origin,
    resolution:[64,32],terrainEpoch:s.terrain.epoch,reliefEpoch:s.relief.epoch});};
  f.update();const before=identity();frame[43]=72;f.update({sunIntensity:72});assert.equal(samePointSkyGeometry(before,identity()),true);
  f.update({terrainRevision:2});assert.equal(samePointSkyGeometry(before,identity()),false);f.owner.dispose();
});
test('active terrain/relief writes all cross epoch boundaries; inactive staging stays separate',()=>{
  assert.equal((source.match(/device\.queue\.writeBuffer\(terrainBuffer,/g)??[]).length,1);
  assert.equal((source.match(/device\.queue\.writeBuffer\(globalReliefBuffer,/g)??[]).length,1);
  assert.equal((source.match(/device\.queue\.writeBuffer\(candidate,/g)??[]).length,1);
});

test('content identity includes terrain attempts and never survives partial atlas failure',()=>{
 const f=fixture();try{
  f.owner.enableContentTracking();f.update();const first=f.owner.getContentIdentity();assert.ok(first);
  f.update();assert.equal(f.owner.getContentIdentity(),first);
  f.update({terrainRevision:2});const second=f.owner.getContentIdentity();assert.ok(second.generation>first.generation);
  f.failTerrainIn(2);
  assert.throws(()=>f.update({terrainPatches:[{id:3}],terrainRevision:3}),/terrain failure/);
  assert.equal(f.owner.getContentIdentity(),null);
  f.update({terrainPatches:[{id:3}],terrainRevision:3});assert.ok(f.owner.getContentIdentity().generation>second.generation);
 }finally{f.owner.dispose();}
});

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
function setup(){
 const scope=vm.createContext({window:{},Float32Array,Uint32Array,Uint16Array,GPUBufferUsage:{STORAGE:128,COPY_DST:8}});
 for(const path of ['engine/character/ray-lod.js','engine/terrain/gpu-packet.js','engine/water/gpu-packet.js','rhi/webgpu-scene-buffers.js'])
  vm.runInContext(readFileSync(new URL('../'+path,import.meta.url),'utf8'),scope);
 let fail=false;const writes=[];
 const device={createBuffer:d=>({...d,destroy(){}}),queue:{writeBuffer(buffer,offset,data){
  writes.push({buffer,offset,data:data.slice()});if(fail){fail=false;throw Error('partial upload');}
 }}};
 const owner=scope.window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(device,{maxSpheres:2});
 return {owner,writes,fail:()=>{fail=true;}};
}
const empty=()=>({sphereCount:0});
const sphere=()=>({sphereCount:1,centers:new Float32Array(3),radii:new Float32Array([1]),
 colors:new Float32Array([1,1,1]),refls:new Float32Array(1),roughs:new Float32Array(1),emissions:new Float32Array(1)});
test('content tracking is opt-in and repeated identical uploads preserve private identity',()=>{
 const f=setup();try{
  f.owner.setScene({},empty());assert.equal(f.owner.getContentIdentity(),null);
  f.owner.enableContentTracking();assert.equal(f.owner.getContentIdentity(),null);
  const scene=sphere();f.owner.setScene({},scene);const first=f.owner.getContentIdentity();
  assert.ok(Object.isFrozen(first));f.owner.setScene({},scene);assert.equal(f.owner.getContentIdentity(),first);
  scene.centers[0]=3;f.owner.setScene({},scene);assert.ok(f.owner.getContentIdentity().generation>first.generation);
  const current=f.owner.getContentIdentity();scene.centers[0]=4;
  assert.equal(f.owner.getContentIdentity(),current,'Input mutation alone cannot alter private uploaded-byte identity');
 }finally{f.owner.dispose();}
});
test('packed signed-zero changes are detected and returned stamp cannot be forged',()=>{
 const f=setup();try{
  f.owner.enableContentTracking();const scene=sphere();f.owner.setScene({},scene);const a=f.owner.getContentIdentity();
  assert.throws(()=>{a.generation=0;},TypeError);scene.centers[0]=-0;
  f.owner.setScene({},scene);assert.ok(f.owner.getContentIdentity().generation>a.generation);
 }finally{f.owner.dispose();}
});
test('box and light packed content changes cannot retain an old scene identity',()=>{
 const f=setup();try{
  f.owner.enableContentTracking();
  const scene={sphereCount:0,boxCount:1,boxCenters:new Float32Array(3),boxHalves:new Float32Array([1,1,1]),
   boxAxes:new Float32Array([1,0,0,0,1,0,0,0,1]),boxMaterials:new Float32Array(3),boxColors:new Float32Array([1,1,1]),
   lineLightCount:1,lineLightP0:new Float32Array(3),lineLightP1:new Float32Array([0,1,0]),
   lineLightMeta:new Float32Array([.1,1]),lineLightColors:new Float32Array([1,1,1])};
  f.owner.setScene({},scene);let previous=f.owner.getContentIdentity();
  for(const array of [scene.boxCenters,scene.boxAxes,scene.boxColors,scene.boxMaterials,scene.lineLightP0,scene.lineLightColors]){
   array[0]+=1;f.owner.setScene({},scene);const next=f.owner.getContentIdentity();assert.ok(next.generation>previous.generation);previous=next;
  }
  f.owner.setScene({},scene);assert.equal(f.owner.getContentIdentity(),previous);
 }finally{f.owner.dispose();}
});
test('failed changed or identical uploads invalidate before retry can publish history identity',()=>{
 for(const changed of [false,true]){
  const f=setup();try{
   f.owner.enableContentTracking();const scene=sphere();f.owner.setScene({},scene);const a=f.owner.getContentIdentity();
   if(changed)scene.centers[0]=7;
   f.fail();assert.throws(()=>f.owner.setScene({},scene),/partial upload/);assert.equal(f.owner.getContentIdentity(),null);
   scene.centers[0]=0;f.owner.setScene({},scene);assert.ok(f.owner.getContentIdentity().generation>a.generation);
  }finally{f.owner.dispose();}
 }
});
test('CPU BVH content mutation invalidates while GPU plans and escaped refit output refuse identity',()=>{
 const f=setup();try{
  f.owner.enableContentTracking();const scene={sphereCount:0,characterShadowBvh:{triCount:1,nodeCount:1,triangleOffset:8,data:new Float32Array(24)}};
  f.owner.setScene({},scene);const a=f.owner.getContentIdentity();f.owner.setScene({},scene);assert.equal(f.owner.getContentIdentity(),a);
  scene.characterShadowBvh.data[10]=2;f.owner.setScene({},scene);assert.ok(f.owner.getContentIdentity().generation>a.generation);
  f.owner.setScene({},empty(),{triCount:1,nodeCount:1,triangleOffset:8});assert.equal(f.owner.getContentIdentity(),null);
  f.owner.setScene({},empty());assert.ok(f.owner.getContentIdentity());
  f.owner.getCharacterShadowRefitOutput();assert.equal(f.owner.getContentIdentity(),null);
  f.owner.setScene({},empty());assert.equal(f.owner.getContentIdentity(),null);
 }finally{f.owner.dispose();}
});
test('budget failures, early scene validation errors and disposal fail closed',()=>{
 const f=setup();try{
  f.owner.enableContentTracking({maxBytes:1});assert.throws(()=>f.owner.setScene({},empty()),/byte budget/);
  assert.equal(f.owner.getContentIdentity(),null);assert.equal(f.owner.getContentTrackingStatus().bytes,0);
  assert.throws(()=>f.owner.enableContentTracking({maxBytes:2}),/cannot change/);
 }finally{f.owner.dispose();}
 assert.throws(()=>f.owner.getContentIdentity(),/disposed/);
 const g=setup();try{
  g.owner.enableContentTracking();g.owner.setScene({},empty());assert.ok(g.owner.getContentIdentity());
  assert.throws(()=>g.owner.setScene({},empty(),{triCount:1,nodeCount:7}),/capacity/);
  assert.equal(g.owner.getContentIdentity(),null);
 }finally{g.owner.dispose();}
});

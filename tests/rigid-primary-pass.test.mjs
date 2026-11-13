import test from 'node:test';
import assert from 'node:assert/strict';
import {createRigidPrimaryPass} from '../rhi/rigid-primary-pass.mjs';
import {createRigidProPass} from '../rhi/rigid-pro-pass.mjs';
import {createRigidPrimaryWGSL,createRigidPrimaryHitDecodeWGSL} from '../shaders/webgpu/rigid-primary.mjs';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
const mesh={positions:[0,0,2,1,0,2,0,1,2],normals:[0,0,-1,0,0,-1,0,0,-1],uvs:[0,0,1,0,0,1],indices:[0,1,2]};
const material={roughness:.7,reflectivity:.3,emission:2};
function fixture(){
 const pipelines=[],modules=[],writes=[],buffers=[],passes=[];
 const device={createBindGroupLayout:d=>d,createPipelineLayout:d=>d,
  createShaderModule:d=>(modules.push(d),{getCompilationInfo:async()=>({messages:[]})}),
  createRenderPipelineAsync:async d=>(pipelines.push(d),{}),createBindGroup:d=>d,
  createBuffer:d=>{const b={...d,dead:0,destroy(){this.dead++;}};buffers.push(b);return b;},
  queue:{writeBuffer:(buffer,offset,data)=>writes.push({buffer,offset,data:data.slice()})}};
 const encoder={beginRenderPass(d){passes.push(d);return {setPipeline(){},setBindGroup(){},setViewport(){},setScissorRect(){},setVertexBuffer(){},setIndexBuffer(){},drawIndexed(){},end(){}};}};
 return {device,encoder,pipelines,modules,writes,buffers,passes};
}
const args=()=>({frame:new Float32Array(104),viewport:{x:7,y:3,width:81,height:57},
 albedoView:{},hitView:{},materialView:{},sceneHitView:{},depthView:{},primaryMaterial:material});

test('primary is a tiny unlit three-target material pass, not a shaded HDR pass',async()=>{
 const f=fixture(),owner=await createRigidPrimaryPass(f.device),meshId=owner.upload(mesh,{},{});owner.beginFrame();
 const input=args(),copy=input.frame.slice();owner.encode(f.encoder,meshId,input);
 assert.equal(f.modules[0].code,createRigidPrimaryWGSL());assert.doesNotMatch(f.modules[0].code,/rigidSurfaceRadiance|staticSun|textureSampleCompare|pow\(/);
 assert.deepEqual(f.pipelines[0].fragment.targets.map(x=>x.format),['rgba16float','rgba32float','rgba16float']);
 assert.equal(f.passes[0].colorAttachments[0].view,input.albedoView);
 assert.deepEqual(input.frame,copy);const u=f.writes.find(x=>x.data.length===104).data;
 assert.equal(u[55],Math.fround(.7));assert.equal(u[59],2);assert.equal(u[63],Math.fround(.3));
 assert.match(createRigidPrimaryHitDecodeWGSL(),/h0.w,h0.xyz,h1.xyz,h1.w,h2.x,h2.y/);
 owner.dispose();assert.ok(f.buffers.every(b=>b.dead===1));
});

test('primary material and borrowed targets reject before uploads, including legacy HDR API',async()=>{
 const f=fixture(),owner=await createRigidPrimaryPass(f.device),id=owner.upload(mesh,{},{});owner.beginFrame();const n=f.writes.length;
 const bad=args();bad.hitView=bad.albedoView;assert.throws(()=>owner.encode(f.encoder,id,bad),/distinct/);
 for(const target of ['albedoView','materialView']){const input=args();input.sceneHitView=input[target];assert.throws(()=>owner.encode(f.encoder,id,input),/sampled scene depth/);}
 assert.throws(()=>owner.encode(f.encoder,id,{...args(),primaryMaterial:{...material,reflectivity:2}}));
 assert.throws(()=>owner.encode(f.encoder,id,{...args(),albedoView:null}),/albedoView/);
 assert.throws(()=>owner.encode(f.encoder,id,{...args(),colorView:{}}),/albedoView/);
 assert.equal(f.writes.length,n);owner.dispose();
 await assert.rejects(createRigidProPass(f.device,{primaryOpaque:true,staticSunShadows:true}),/Unlit/);
 await assert.rejects(createRigidProPass(f.device,{primaryOpaque:1}),/capability/);
});

test('sibling views keep independent immutable material uniforms until submission',async()=>{
 const f=fixture(),owner=await createRigidPrimaryPass(f.device,{maxDraws:2}),id=owner.upload(mesh,{},{});owner.beginFrame();
 owner.encode(f.encoder,id,args());owner.encode(f.encoder,id,{...args(),primaryMaterial:{roughness:.2,reflectivity:.8,emission:0}});
 const writes=f.writes.filter(x=>x.data.length===104);assert.notEqual(writes[0].buffer,writes[1].buffer);
 assert.equal(writes[0].data[63],Math.fround(.3));assert.equal(writes[1].data[63],Math.fround(.8));
 assert.throws(()=>owner.encode(f.encoder,id,args()),/budget/);owner.dispose();
});

test('scaled primary emits metre depth while legacy shader remains the default',async()=>{
 const f=fixture(),owner=await createRigidPrimaryPass(f.device,{metersPerUnit:1000}),id=owner.upload(mesh,{},{});owner.beginFrame();
 owner.encode(f.encoder,id,args());assert.equal(f.writes.find(w=>w.data.length===104).data[51],1000);
 assert.equal(f.modules[0].code,createRigidPrimaryWGSL({scaledMetricDepth:true}));
 assert.match(f.modules[0].code,/length\(input.position-frame.camera.xyz\)\*frame.camera.w/);
 assert.doesNotMatch(createRigidPrimaryWGSL(),/\*frame.camera.w/);owner.dispose();
 await assert.rejects(createRigidPrimaryPass(f.device,{metersPerUnit:.001}),/unit scale/);
 await assert.rejects(createRigidProPass(f.device,{primaryMetersPerUnit:1000}),/unlit primary/);
});

const validator=process.env.AIR_WGSL_VALIDATOR||'native/target/debug/wgsl-validate.exe';
test('shared unlit primary WGSL also validates through native Naga',{skip:!existsSync(validator)},()=>{
 for(const scaledMetricDepth of [false,true]){
  const result=spawnSync(validator,[],{input:createRigidPrimaryWGSL({scaledMetricDepth}),encoding:'utf8',windowsHide:true,timeout:30000});
  assert.ifError(result.error);assert.equal(result.status,0,result.stderr+result.stdout);
 }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createRigidProPass} from '../rhi/rigid-pro-pass.mjs';
import {RIGID_PRO_SURFACE_WGSL} from '../shaders/webgpu/rigid-pro-surface.mjs';
const mesh={positions:[0,0,0,1,0,0,0,1,0],normals:[0,0,1,0,0,1,0,0,1],uvs:[0,0,1,0,0,1],indices:[0,1,2]};
function fixture(){const buffers=[],writes=[],pipelines=[],passes=[];const device={
 createBindGroupLayout:x=>x,createPipelineLayout:x=>x,createShaderModule:()=>({getCompilationInfo:async()=>({messages:[]})}),
 createRenderPipelineAsync:async d=>{pipelines.push(d);return{};},createBindGroup:d=>d,
 createBuffer:d=>{const b={...d,destroyed:0,destroy(){this.destroyed++;}};buffers.push(b);return b;},
 queue:{writeBuffer:(b,o,a)=>writes.push({buffer:b,data:a.slice()})}};
 return {device,buffers,writes,pipelines,passes,encoder:{beginRenderPass(d){passes.push(d);return{setPipeline(){},setBindGroup(){},setViewport(){},setScissorRect(){},setVertexBuffer(){},setIndexBuffer(){},drawIndexed(){},end(){}};}}};}
const options=()=>({frame:new Float32Array(104),viewport:{x:0,y:0,width:100,height:80},colorView:{},hitView:{},materialView:{},sceneHitView:{},depthView:{}});
test('Pro pass targets canonical HDR/full-f32 metric hit/material with distinct pre-submit eye uniforms',async()=>{
 const f=fixture(),pass=await createRigidProPass(f.device,{maxDraws:2}),handle=pass.upload(mesh,{},{});pass.beginFrame();
 const a=options(),b=options();a.frame[28]=1;b.frame[28]=2;pass.encode(f.encoder,handle,a);pass.encode(f.encoder,handle,b);
 const uniforms=f.writes.filter(w=>w.data.length===104);assert.equal(uniforms.length,2);assert.notEqual(uniforms[0].buffer,uniforms[1].buffer);
 assert.equal(uniforms[0].data[28],1);assert.equal(uniforms[1].data[28],2);
 assert.deepEqual(f.pipelines[0].fragment.targets.map(t=>t.format),['rgba16float','rgba32float','rgba16float']);
 assert.throws(()=>pass.encode(f.encoder,handle,options()),/budget/);
 pass.beginFrame();pass.encode(f.encoder,handle,options());assert.equal(f.buffers.length,4);
 pass.dispose();pass.dispose();assert.ok(f.buffers.every(b=>b.destroyed===1));
});
test('invalid MRT alias, frame and viewport reject before new GPU uploads',async()=>{
 const f=fixture(),pass=await createRigidProPass(f.device),handle=pass.upload(mesh,{},{});pass.beginFrame();const n=f.writes.length;
 const a=options();a.sceneHitView=a.hitView;assert.throws(()=>pass.encode(f.encoder,handle,a));
 assert.throws(()=>pass.encode(f.encoder,handle,{...options(),frame:new Float32Array(64)}));
 assert.throws(()=>pass.encode(f.encoder,handle,{...options(),viewport:{x:-1,y:0,width:1,height:1}}));
 assert.equal(f.writes.length,n);pass.dispose();
});
const validator=process.env.AIR_WGSL_VALIDATOR||'.air-agents/validate-wgsl-cpu.exe';
test('actual Pro WGSL validates in Naga; not a GPU/image proof',{skip:!process.env.AIR_WGSL_VALIDATOR&&!existsSync(validator)},()=>{
 const r=spawnSync(validator,[],{input:RIGID_PRO_SURFACE_WGSL,encoding:'utf8',windowsHide:true,timeout:30000});assert.ifError(r.error);assert.equal(r.status,0,r.stderr+r.stdout);
});

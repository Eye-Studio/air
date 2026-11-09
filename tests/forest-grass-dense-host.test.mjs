import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createForestGrassInstances} from '../engine/render/forest-grass-instances.mjs';
import {createForestGrassPass} from '../rhi/forest-grass-pass.mjs';
import {restoreStandardGrassHost} from './helpers/dense-grass-host-revision.mjs';
const patch={queryLocal:()=>({height:0}),queryHeightLocal:()=>0};
const select=profile=>{const cover=createForestGrassInstances({patch,enabled:true,profile});cover.beginFrame();const selection=cover.select({cameraLocal:[0,2,0]});return {cover,selection};};
function fixture(){const writes=[],buffers=[],pipelines=[];
 const device={limits:{minUniformBufferOffsetAlignment:256,maxBufferSize:268435456},queue:{writeBuffer:(buffer,offset,value)=>writes.push({buffer,value:value.slice()}),onSubmittedWorkDone:async()=>{}},
  createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createBindGroup:d=>d,createShaderModule:d=>({...d,getCompilationInfo:async()=>({messages:[]})}),
  createRenderPipelineAsync:async d=>(pipelines.push(d),d),createBuffer:d=>{const b={...d,dead:0,destroy(){this.dead++;}};buffers.push(b);return b;}};
 const encoder={beginRenderPass:()=>({setPipeline(){},setViewport(){},setScissorRect(){},setVertexBuffer(){},setIndexBuffer(){},setBindGroup(){},drawIndexed(){},end(){}})};
 const frame=new Float32Array(104);for(const at of [0,16,32,64,80])for(let i=0;i<4;i++)frame[at+i*5]=1;
 const resources={frame,viewSlot:0,viewport:{x:0,y:0,width:64,height:64},colorView:{},hitView:{},materialView:{},sceneHitView:{},depthView:{},colorMap:{},sampler:{}};
 return {device,encoder,writes,buffers,pipelines,resources};
}
test('browser selects matching dense CPU and GPU owners; reversal preserves exact historical calls',()=>{
 const source=readFileSync(new URL('../rhi/webgpu.js',import.meta.url),'utf8');
 assert.match(source,/EngineForestGrass.instances\(\{patch,enabled:true,profile:'dense'\}\)/);
 assert.match(source,/EngineForestGrass.create\(device,\{enabled:true,staticSunShadows,cascadedSunShadows,profile:'dense'\}\)/);
 const old=restoreStandardGrassHost(source);assert.doesNotMatch(old,/profile:'dense'/);assert.equal(restoreStandardGrassHost(old),old);
 assert.throws(()=>restoreStandardGrassHost(source.replace("instances({patch,enabled:true,profile:'dense'})","instances({patch,enabled:true,profile:'dense',oops:1})")),/Unreviewed/);
 assert.throws(()=>restoreStandardGrassHost(source+"\nprofile:'dense';"),/remainder/);
});
test('dense owner admits larger tiles without raising global triangle budget or changing shader',async()=>{
 const f=fixture(),{cover,selection}=select('dense'),pass=createForestGrassPass(f.device,{enabled:true,profile:'dense',staticSunShadows:false});
 await pass.prepare();pass.beginFrame();const result=pass.encode(f.encoder,selection,f.resources);assert.equal(result.instances,2304);
 assert.ok(result.instances<=32768);await pass.afterSubmit(f.encoder);await pass.dispose();cover.dispose();assert.ok(f.buffers.every(b=>b.dead===1));
});
test('mismatched density domains reject before uploads; dense OFF remains allocation-free',async()=>{
 const f=fixture(),standard=select('standard'),dense=select('dense'),a=createForestGrassPass(f.device,{enabled:true,staticSunShadows:false}),b=createForestGrassPass(f.device,{enabled:true,profile:'dense',staticSunShadows:false});
 await a.prepare();await b.prepare();a.beginFrame();b.beginFrame();const n=f.writes.length;
 assert.throws(()=>a.encode(f.encoder,dense.selection,f.resources),/budget/);assert.throws(()=>b.encode(f.encoder,standard.selection,f.resources),/budget/);assert.equal(f.writes.length,n);
 await a.dispose();await b.dispose();standard.cover.dispose();dense.cover.dispose();
 const empty=fixture(),off=createForestGrassPass(empty.device,{profile:'dense'});assert.equal(await off.prepare(),false);assert.equal(empty.buffers.length,0);await off.dispose();
 assert.throws(()=>createForestGrassPass(empty.device,{profile:'bad'}),/profile/);
});

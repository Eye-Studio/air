import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadRayTransport} from './helpers/ray-transport.mjs';
import {createRasterSeedPrimaryPass} from '../rhi/raster-seed-primary-pass.mjs';
import {encodeCapturedSeedPrimary} from '../tools/helpers/seeded-primary-rhi-capture.mjs';
const h=await loadRayTransport('glass'),window={};
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
const source=h.manifest.buildRayPassWGSL(h.ray,'trace',{maxSpheres:32,worldGeometry:true,globalRelief:true,
  orbitalGeometry:false,primaryWater:false,dryWaterSource:true,cloudTransport:false,lineLighting:false,pruneStageFunctions:false});
function frame(viewSlot=0){const uniforms=new Float32Array(124);uniforms.set([4,2,0,0]);uniforms[7]=70;uniforms[57]=-6371000;uniforms[89]=6371000;
  uniforms.set([0,0,1],72);uniforms.set([1,0,0],76);uniforms.set([0,1,0],80);
  return {uniforms,targetWidth:4,targetHeight:2,viewport:{x:0,y:0,width:4,height:2},sourceGeneration:1,targetGeneration:1,viewSlot};}
async function setup({failAt=0}={}){
  const log=[],resources=[];let release,allocations=0;
  const fence=new Promise(resolve=>{release=resolve;});
  const resource=d=>{if(++allocations===failAt)throw Error('allocation');const r={descriptor:d,destroy(){log.push('destroy');},createView(){return {label:d.label};}};resources.push(r);return r;};
  const device={queue:{writeBuffer(buffer,offset,data){log.push(['write',buffer,data.slice()]);},onSubmittedWorkDone(){log.push('fence');return fence;}},
    createBindGroupLayout:d=>d,createPipelineLayout:d=>d,createShaderModule:d=>d,
    async createComputePipelineAsync(d){log.push(d.compute.entryPoint);return d.compute.entryPoint;},
    createTexture:resource,createBuffer:resource,createBindGroup:d=>d};
  const options={device,source,selector:window.EngineWgslModuleSelector,sceneBindGroupLayout:{},primaryBindGroupLayout:{},targetWidth:4,targetHeight:2,maxViews:2};
  const encoder={beginRenderPass(d){log.push(['clear',d]);return {end(){log.push('clear-end');}};},
    beginComputePass(){log.push('compute');return {setBindGroup(i){log.push(['group',i]);},setPipeline(p){log.push(p);},dispatchWorkgroups(...n){log.push(n);},end(){log.push('compute-end');}};}};
  return {log,resources,release,encoder,options,create:()=>createRasterSeedPrimaryPass(options)};
}
const args=(s,f=frame(),encodeSeed=()=>true)=>({encoder:s.encoder,sceneBindGroup:{},primaryBindGroup:{},frame:f,encodeSeed});
test('sequential pipelines, compatible MRT clear, callback, covered then fallback and per-slot metadata',async()=>{
  const s=await setup(),owner=await s.create();assert.deepEqual(s.log.slice(0,2),['traceRasterCoveredMain','traceRasterFallbackMain']);
  assert.deepEqual(s.resources.slice(0,4).map(r=>r.descriptor.format),['rgba32float','rgba16float','rgba16float','depth32float']);
  owner.beginFrame();const original=frame();
  assert.equal(owner.encode(args(s,original,borrowed=>{s.log.push('callback');assert.notEqual(borrowed.frame.uniforms,original.uniforms);assert.ok(Object.isFrozen(borrowed.viewport));return true;})),true);
  const clear=s.log.find(x=>Array.isArray(x)&&x[0]==='clear')[1];
  assert.deepEqual(clear.colorAttachments.map(a=>a.view.label),['raster-seed-0-albedo','raster-seed-0-hit','raster-seed-0-material']);
  assert.ok(s.log.indexOf('callback')<s.log.indexOf('compute'));
  assert.deepEqual(s.log.filter(x=>typeof x==='string'&&x.startsWith('trace')).slice(2),['traceRasterCoveredMain','traceRasterFallbackMain']);
  owner.encode(args(s,frame(1)));const writes=s.log.filter(x=>x[0]==='write');assert.notEqual(writes[0][1],writes[1][1]);assert.equal(writes[0][2].byteLength,224);
  assert.throws(()=>owner.encode(args(s)),/Duplicate/);assert.throws(()=>owner.encode({...args(s),encoder:{...s.encoder}}),/Mixed/);
  owner.afterSubmit(s.encoder);const disposed=owner.dispose();assert.equal(s.log.includes('destroy'),false);s.release();await disposed;assert.equal(s.log.filter(x=>x==='destroy').length,10);
});
test('bad contracts reject without encoding or queue writes',async()=>{
  const s=await setup(),owner=await s.create();owner.beginFrame();const start=s.log.length;
  for(const change of [{targetWidth:5},{targetHeight:3},{viewSlot:2},{sourceGeneration:0},{enabled:false}])assert.equal(owner.encode(args(s,{...frame(),...change})),false);
  assert.equal(s.log.length,start);owner.discard();s.release();await owner.dispose();
});
test('throws, thenables, refusal and stale snapshots poison frame until discard',async()=>{
  for(const callback of [()=>{throw Error('callback');},()=>Promise.resolve(true),()=>Promise.reject(Error('async callback')),()=>false,
    borrowed=>{borrowed.frame.uniforms[4]++;return true;}]){
    const s=await setup(),owner=await s.create();owner.beginFrame();assert.throws(()=>owner.encode(args(s,frame(),callback)));
    assert.throws(()=>owner.afterSubmit(s.encoder));assert.throws(()=>owner.encode(args(s)));assert.throws(()=>owner.dispose());
    assert.equal(s.log.includes('compute'),false);assert.equal(s.log.some(x=>x[0]==='write'),false);owner.discard();s.release();await owner.dispose();
  }
  const s=await setup(),owner=await s.create(),f=frame();owner.beginFrame();assert.throws(()=>owner.encode(args(s,f,()=>{f.uniforms[4]++;return true;})),/Stale/);owner.discard();s.release();await owner.dispose();
});
test('lifecycle and partial allocation cleanup',async()=>{
  const s=await setup(),owner=await s.create();assert.throws(()=>owner.encode(args(s)));owner.beginFrame();assert.throws(()=>owner.beginFrame());
  assert.throws(()=>owner.afterSubmit(s.encoder));owner.discard();s.release();const p=owner.dispose();assert.equal(owner.dispose(),p);await p;assert.throws(()=>owner.beginFrame());
  const broken=await setup({failAt:4});await assert.rejects(broken.create(),/allocation/);assert.equal(broken.log.filter(x=>x==='destroy').length,3);
});
test('flat host inputs and callback reentrancy protection',async()=>{
  const s=await setup(),owner=await s.create();owner.beginFrame();
  const {frame:f,...rest}=args(s);
  assert.equal(owner.encode({...rest,...f,encodeSeed(){assert.throws(()=>owner.discard(),/active/);assert.throws(()=>owner.encode(args(s)),/discard/);return true;}}),true);
  owner.afterSubmit(s.encoder);s.release();await owner.dispose();
});
test('second pipeline failure stops before allocating targets',async()=>{
  const s=await setup();let calls=0;
  s.options.device.createComputePipelineAsync=async()=>{if(++calls===2)throw Error('pipeline');return {};};
  await assert.rejects(s.create(),/pipeline/);assert.equal(calls,2);assert.equal(s.resources.length,0);
});

test('failed disposal fence retains resources and permits explicit retry',async()=>{
  const s=await setup(),owner=await s.create();let calls=0;
  s.options.device.queue.onSubmittedWorkDone=()=>++calls===1?Promise.reject(Error('fence')):Promise.resolve();
  await assert.rejects(owner.dispose(),/fence/);assert.equal(s.log.includes('destroy'),false);
  await owner.dispose();assert.equal(s.log.filter(x=>x==='destroy').length,10);
});

test('headless VM frame must be copied across its realm before strict seed admission',async()=>{
  const s=await setup(),owner=await s.create(),input=frame();
  const foreign=vm.runInNewContext('Float32Array.from(words)',{words:Array.from(input.uniforms)});
  assert.equal(foreign instanceof Float32Array,false);owner.beginFrame();
  assert.equal(owner.encode(args(s,{...input,uniforms:foreign})),false);
  assert.equal(owner.encode(args(s,{...input,uniforms:Float32Array.from(foreign)})),true);
  owner.afterSubmit(s.encoder);s.release();await owner.dispose();
});

test('actual QA bridge separates game frame metadata and marshals the seed frame DTO',async()=>{
  const s=await setup(),owner=await s.create(),f=frame();
  const foreign=vm.runInNewContext('Float32Array.from(words)',{words:Array.from(f.uniforms)});
  const inputs={...args(s),...f,uniforms:foreign,frame:{fov:70,aperture:0,rasterRigidPending:true}};
  owner.beginFrame();let called=false;
  assert.equal(owner.encode(inputs),false,'Game frame metadata is not the seed descriptor');
  assert.equal(encodeCapturedSeedPrimary(owner,inputs,()=>{called=true;},1),true);
  assert.equal(called,true);owner.afterSubmit(s.encoder);s.release();await owner.dispose();
});

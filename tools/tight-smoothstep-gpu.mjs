import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {f32IntervalCoreWgsl} from '../shaders/webgpu/f32-interval-core.mjs';
import {tightSmoothstepBoundsWgsl} from '../shaders/webgpu/tight-smoothstep-bounds.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
const[dawn,out]=process.argv.slice(2);await mkdir(out);
const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v,null,2));
const points=[[0,1],...Array.from({length:1000},(_,i)=>[Math.fround(i/1000),Math.fround((i+1)/1000)])];
const values=new Float32Array(points.flat()),poison=Buffer.alloc((points.length+1)*32,0xde);
const code=f32IntervalCoreWgsl+tightSmoothstepBoundsWgsl+`
@group(0) @binding(0) var<storage,read> cases:array<vec2f>;
@group(0) @binding(1) var<storage,read_write> outputs:array<vec4f>;
fn scalarWeight(t:f32)->f32{return t*t*(3.0-2.0*t);}
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=arrayLength(&cases)){return;}let t=cases[gid.x];
 outputs[gid.x*2u]=vec4f(airIvSmoothstepTight(t),airIvSmoothstepRaw(t));
 outputs[gid.x*2u+1u]=vec4f(scalarWeight(t.x),scalarWeight((t.x+t.y)*0.5),scalarWeight(t.y),1.0);
}`;
await save('shader.wgsl',code);await save('input.bin',Buffer.from(values.buffer));
const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
 const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
 const device=await adapter.requestDevice(),owned=[],errors=[];let closing=false;
 device.addEventListener('uncapturederror',e=>errors.push(e.error.message));device.lost.then(i=>{if(!closing)errors.push(i.message);});
 const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
 try{
  device.pushErrorScope('validation');const module=device.createShaderModule({code});
  assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
  const input=buffer(values.byteLength,128|8),output=buffer(poison.length,128|8|4),read=buffer(poison.length,1|8);
  device.queue.writeBuffer(input,0,values);device.queue.writeBuffer(output,0,poison);
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[[0,input],[1,output]].map(([binding,buffer])=>({binding,resource:{buffer}}))});
  const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(points.length/64));pass.end();
  encoder.copyBufferToBuffer(output,0,read,0,poison.length);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();await read.mapAsync(1);
  const raw=Buffer.from(new Uint8Array(read.getMappedRange()));read.unmap();await save('output.bin',raw);let tighter=0;
  for(let i=0;i<points.length;i++){
   const o=i*32,lo=raw.readFloatLE(o),hi=raw.readFloatLE(o+4),oldLo=raw.readFloatLE(o+8),oldHi=raw.readFloatLE(o+12);
   assert.ok([lo,hi,oldLo,oldHi].every(Number.isFinite)&&lo<=hi&&lo>=oldLo&&hi<=oldHi);
   if(hi-lo<oldHi-oldLo)tighter++;
   for(const k of [16,20,24]){const v=raw.readFloatLE(o+k);assert.ok(v>=lo&&v<=hi);}
   assert.equal(raw.readFloatLE(o+28),1);
  }
  assert.ok(raw.readFloatLE(0)<0&&raw.readFloatLE(4)>1&&raw.readFloatLE(4)-raw.readFloatLE(0)<1.0001);
  assert.deepEqual(raw.subarray(points.length*32),poison.subarray(points.length*32));
  assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
  await save('result.json',{count:points.length,samples:points.length*3,tighter,errors,sourceCoverageCertified:false,gpuCertified:false,
   scope:'GPU polynomial arithmetic/model samples only; no complete field/visibility/image/FPS acceptance'});
 }finally{closing=true;owned.forEach(b=>b.destroy());device.destroy();}
});

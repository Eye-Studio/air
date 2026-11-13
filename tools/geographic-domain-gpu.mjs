import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {f32IntervalCoreWgsl} from '../shaders/webgpu/f32-interval-core.mjs';
import {geographicDomainQueryWgsl} from '../shaders/webgpu/geographic-domain-query.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
const [dawn,out]=process.argv.slice(2);await mkdir(out);
const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v,null,2));
const base=[[-1,1],[1,2],[10,11],[0,0],[1,1],[-1,-1],[1,1]];
const cases=[{name:'inside',expected:1},{name:'outside-latitude',replace:[1,[20,21]],expected:0},
 {name:'boundary',replace:[0,[10,11]],expected:0},{name:'negative-z',replace:[2,[-11,-10]],expected:0},
 {name:'invalid-vector',replace:[0,[2,1]],expected:0},{name:'invalid-boundary',replace:[3,[2,1]],expected:0},
 {name:'nan',replace:[1,[NaN,NaN]],expected:0},{name:'overflow',replace:[2,[1e30,1e31]],expected:0},
 {name:'negative-latitude',replace:[1,[-2,-1]],expected:0},{name:'zero-crossing',replace:[2,[-1,1]],expected:0}];
const values=new Float32Array(cases.length*14);
cases.forEach((c,i)=>{const row=base.map(v=>v.slice());if(c.replace)row[c.replace[0]]=c.replace[1];values.set(row.flat(),i*14);});
const code=f32IntervalCoreWgsl+geographicDomainQueryWgsl+`
struct Query{x:vec2f,y:vec2f,z:vec2f,latLo:vec2f,latHi:vec2f,lonLo:vec2f,lonHi:vec2f,}
@group(0) @binding(0) var<storage,read> queries:array<Query>;
@group(0) @binding(1) var<storage,read_write> results:array<u32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=arrayLength(&queries)){return;}
 let q=queries[gid.x];results[gid.x]=select(0u,1u,geographicDomainContains(q.x,q.y,q.z,q.latLo,q.latHi,q.lonLo,q.lonHi));
}`;
await save('probe.wgsl',code);await save('input.bin',Buffer.from(values.buffer));await save('cases.json',cases);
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
  const input=buffer(values.byteLength,128|8),output=buffer((cases.length+1)*4,128|8|4),read=buffer(output.size,1|8);
  device.queue.writeBuffer(input,0,values);device.queue.writeBuffer(output,0,new Uint32Array(cases.length+1).fill(0xdeadbeef));
  const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:output}}]});
  const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(cases.length/64));pass.end();
  encoder.copyBufferToBuffer(output,0,read,0,output.size);device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();await read.mapAsync(1);
  const raw=Buffer.from(new Uint8Array(read.getMappedRange()));read.unmap();await save('output.bin',raw);
  cases.forEach((c,i)=>assert.equal(raw.readUInt32LE(i*4),c.expected,c.name));assert.equal(raw.readUInt32LE(cases.length*4),0xdeadbeef);
  assert.equal(await device.popErrorScope(),null);assert.deepEqual(errors,[]);
  await save('result.json',{count:cases.length,errors,sourceCoverageCertified:false,gpuCertified:false,scope:'Synthetic interval predicate only, not canonical ray enclosure or scene acceptance'});
 }finally{closing=true;owned.forEach(b=>b.destroy());device.destroy();}
});

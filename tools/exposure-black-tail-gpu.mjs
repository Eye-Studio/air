import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createExposureMeterWGSL,decodeExposureMeter} from '../shaders/webgpu/exposure-meter.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
const [dawn,destination]=process.argv.slice(2),out=resolve(destination);await mkdir(out);
const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||ArrayBuffer.isView(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
const cases=[{name:'half-black',values:Array.from({length:256},(_,i)=>i%16<8?0:.3)},
 {name:'mostly-black',values:Array.from({length:256},(_,i)=>i%64<8?.3:0)},
 {name:'night-uniform',values:Array(256).fill(.0005)},
 {name:'all-black',values:Array(256).fill(0)},
 {name:'lit-uniform',values:Array(256).fill(.18)}];
await save('cases.json',cases);
const report={scope:'Actual32B meter reduction and CPU decode; not ordinary game/character visual acceptance',errors:[],records:[]};
await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
 const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
 const device=await adapter.requestDevice(),owned=[],own=x=>(owned.push(x),x);
 let closing=false;const lost=device.lost.then(info=>{if(!closing)report.errors.push(info.message);});
 device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
 try{
  device.pushErrorScope('validation');
  const tex=own(device.createTexture({size:[16,16],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
  const output=own(device.createBuffer({size:32,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC}));
  const read=own(device.createBuffer({size:32,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
  const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},
   {binding:1,visibility:4,buffer:{type:'storage'}}]});
  const group=device.createBindGroup({layout,entries:[{binding:0,resource:tex.createView()},{binding:1,resource:{buffer:output}}]});
  for(const rejectBlackTail of [false,true]){
   const label=rejectBlackTail?'protected':'legacy',code=createExposureMeterWGSL({rejectBlackTail});await save(label+'.wgsl',code);
   const module=device.createShaderModule({code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
   const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module,entryPoint:'meter'}});
   for(const c of cases){
    const data=Float32Array.from(c.values.flatMap(v=>[v,v,v,1]));device.queue.writeTexture({texture:tex},data,{bytesPerRow:256},[16,16]);
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(2,2);pass.end();
    encoder.copyBufferToBuffer(output,0,read,0,32);device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
    const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();await save(label+'-'+c.name+'.bin',bytes);
    const value=decodeExposureMeter(new Float32Array(bytes.buffer,bytes.byteOffset,8));
    report.records.push({name:c.name,policy:label,...value});
    if(rejectBlackTail&&c.name==='all-black')assert.equal(value,null);
    else if(rejectBlackTail)assert.ok(Math.abs(value.luminance-c.values.find(v=>v>0))<1e-7);
   }
  }
  const old=report.records.find(r=>r.name==='half-black'&&r.policy==='legacy'),fixed=report.records.find(r=>r.name==='half-black'&&r.policy==='protected');
  assert.ok(old.luminance<.01&&fixed.luminance>.29);
  assert.equal(await device.popErrorScope(),null);assert.deepEqual(report.errors,[]);
 }finally{await device.queue.onSubmittedWorkDone();for(const r of owned.reverse())r.destroy();closing=true;device.destroy();await lost;}
 assert.deepEqual(report.errors,[]);
});
await save('report.json',report);console.log(JSON.stringify(report));

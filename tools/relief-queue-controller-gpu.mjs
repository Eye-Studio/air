import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {reliefQueueControllerWgsl} from '../shaders/webgpu/relief-queue-controller.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
const[dawn,out]=process.argv.slice(2);assert.ok(dawn&&out);await mkdir(resolve(out));
const save=(n,v)=>writeFile(join(out,n),Buffer.isBuffer(v)||typeof v==='string'?v:JSON.stringify(v,null,2),{flag:'wx'});
await save('shader.wgsl',reliefQueueControllerWgsl);
const api=await import(pathToFileURL(resolve(dawn)));Object.assign(globalThis,api.globals);
await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
  const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
  const device=await adapter.requestDevice();let closing=false;const errors=[],lost=device.lost.then(i=>{if(!closing)errors.push(i.message);});device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
  let scope=true;try{
  device.pushErrorScope('validation');const module=device.createShaderModule({code:reliefQueueControllerWgsl}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save('diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
  const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'airReliefQueueController'}}),results=[];
  for(const variant of ['normal','capacity','epoch','incomplete','budget','overcount']){
    const owned=[],own=b=>(owned.push(b),b),capacity=variant==='capacity'?1:2,cases=Buffer.alloc(192),work=Buffer.alloc(192),control=Buffer.alloc(32),rays=Buffer.alloc(32),policy=Buffer.alloc(32);
    for(let i=0;i<2;i++){
      cases.writeUInt32LE(i,i*96+12);cases.writeFloatLE(0,i*96+32);cases.writeFloatLE(8,i*96+36);cases.writeUInt32LE(7,i*96+44);
      work.writeFloatLE(i===0?1:-1,i*96);work.writeFloatLE(2,i*96+4);work.writeUInt32LE(2,i*96+64);
      [4,31,3,0].forEach((v,k)=>work.writeUInt32LE(v,i*96+80+k*4));[1,0,0,7].forEach((v,k)=>rays.writeUInt32LE(v,i*16+k*4));
    }
    control.writeUInt32LE(variant==='overcount'?3:2,0);control.writeUInt32LE(variant==='epoch'?6:7,4);
    [7,variant==='budget'?1:128,32,2].forEach((v,k)=>policy.writeUInt32LE(v,k*4));policy.writeFloatLE(.25,16);
    if(variant==='incomplete')work.writeUInt32LE(0,96+80);
    const upload=(b,usage=GPUBufferUsage.STORAGE)=>{const r=own(device.createBuffer({size:b.length,usage:usage|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC}));device.queue.writeBuffer(r,0,b);return r;};
    const ci=upload(cases),wi=upload(work),co=upload(Buffer.alloc(capacity*96)),ic=upload(control),oc=upload(Buffer.alloc(32)),rs=upload(rays),pu=upload(policy,GPUBufferUsage.UNIFORM),rb=own(device.createBuffer({size:capacity*96+64,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
    try{
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[ci,wi,co,ic,oc,rs,pu].map((buffer,binding)=>({binding,resource:{buffer}}))});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(1);pass.end();encoder.copyBufferToBuffer(co,0,rb,0,capacity*96);encoder.copyBufferToBuffer(oc,0,rb,capacity*96,32);encoder.copyBufferToBuffer(rs,0,rb,capacity*96+32,32);device.queue.submit([encoder.finish()]);
      await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save(variant+'.bin',actual);
      const at=capacity*96,count=actual.readUInt32LE(at),fault=actual.readUInt32LE(at+8),state=[0,1].map(i=>Array.from({length:4},(_,k)=>actual.readUInt32LE(at+32+i*16+k*4)));
      if(variant==='normal'){assert.equal(count,2);assert.deepEqual(state,[[1,1,0,7],[3,0,0,7]]);assert.equal(actual.readFloatLE(36),4);assert.equal(actual.readFloatLE(96+32),4);assert.equal(actual.readUInt32LE(at+16),1);}
      else if(variant==='capacity'){assert.equal(count,1);assert.equal(state[1][2],1);}
      else if(variant==='epoch'||variant==='overcount'){assert.equal(count,0);assert.equal(fault,1);assert.ok(state.every(s=>s[2]===1));}
      else{assert.equal(count,0);assert.equal(state[1][2],1);}
      results.push({variant,count,fault,state});
    }finally{for(const b of owned)b.destroy();}
  }
  const validation=await device.popErrorScope();scope=false;assert.equal(validation,null);assert.deepEqual(errors,[]);await save('report.json',{passed:true,adapter:{vendor:adapter.info.vendor,device:adapter.info.device},errors,results,scope:'Controller-only GPU fixture, not complete resident traversal or runtime acceptance'});
  }finally{if(scope)await device.popErrorScope();closing=true;device.destroy();await lost;}
});

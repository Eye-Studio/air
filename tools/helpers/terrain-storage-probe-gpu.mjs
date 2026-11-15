import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {withDawnRuntime} from '../dawn-runtime-owner.mjs';

/** Shared lifetime for terrain QA storage probes, not an ordinary renderer. */
export async function runTerrainStorageProbe(dawn,{source,entryPoint,uniforms,field,input,outputBytes,workgroups}){
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);const errors=[];let result;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[];let closing=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));const lost=device.lost.then(info=>{if(!closing)errors.push(info.message);});
    const own=b=>(owned.push(b),b),upload=(data,usage)=>{
      const b=own(device.createBuffer({size:data.byteLength,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,data);return b;
    };
    device.pushErrorScope('validation');
    try{
      const u=upload(uniforms,GPUBufferUsage.UNIFORM),f=upload(field,GPUBufferUsage.STORAGE),i=upload(input,GPUBufferUsage.STORAGE);
      const o=upload(new Uint32Array(outputBytes/4).fill(0xdeadbeef),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
      const rb=own(device.createBuffer({size:outputBytes,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
      const module=device.createShaderModule({code:source}),diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
      assert.ok(!diagnostics.some(m=>m.type==='error'),JSON.stringify(diagnostics));const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}});
      const group=(index,entries)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(index),entries:entries.map(([binding,buffer])=>({binding,resource:{buffer}}))});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);
      pass.setBindGroup(0,group(0,[[0,u],[18,f]]));pass.setBindGroup(1,group(1,[[30,i],[31,o]]));
      pass.dispatchWorkgroups(workgroups);pass.end();encoder.copyBufferToBuffer(o,0,rb,0,outputBytes);device.queue.submit([encoder.finish()]);
      await rb.mapAsync(GPUMapMode.READ);let bytes;try{bytes=Buffer.from(rb.getMappedRange().slice(0));}finally{rb.unmap();}
      result={bytes,diagnostics,adapter:adapter.info.description,errors};
    }finally{
      const error=await device.popErrorScope();if(error)errors.push(error.message);await device.queue.onSubmittedWorkDone().catch(e=>errors.push(String(e)));
      for(const b of owned.reverse())b.destroy();closing=true;device.destroy();await lost;
    }
  });
  assert.deepEqual(errors,[]);return result;
}

import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildSeededPrimaryFixture,checkSeededPrimary} from './helpers/seeded-primary-fixture.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
async function run(dawn,out){
  await mkdir(out);const f=await buildSeededPrimaryFixture(),save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  await save('source.wgsl',f.source);await save('uniforms.bin',f.uniforms);await save('spheres.bin',f.spheres);await save('boxes.bin',f.boxes);
  await save('metadata.json',{declarations:f.declarations,expected:f.expected});
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);const errors=[];let report;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[];let closing=false;const lost=device.lost.then(info=>{if(!closing)errors.push(info.message);});
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));const own=x=>(owned.push(x),x);
    const upload=(data,usage)=>{const b=own(device.createBuffer({size:data.byteLength,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,data);return b;};
    device.pushErrorScope('validation');
    try{
      const module=device.createShaderModule({code:f.source}),diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
      await save('diagnostics.json',diagnostics);assert.ok(!diagnostics.some(m=>m.type==='error'));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaSeededPrimary'}}),entries=[];
      for(const d of f.declarations){
        let resource;
        if(d.address==='uniform')resource={buffer:upload(f.uniforms,GPUBufferUsage.UNIFORM)};
        else if(d.address?.startsWith('storage'))resource={buffer:upload(d.name==='spheres'?f.spheres:d.name==='boxes'?f.boxes:new Uint8Array(1024*1024),GPUBufferUsage.STORAGE)};
        else if(d.type==='sampler')resource=device.createSampler();
        else if(d.type==='texture_2d<f32>'){
          const t=own(device.createTexture({size:[1,1],format:'rgba8unorm',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
          device.queue.writeTexture({texture:t},new Uint8Array([255,255,255,255]),{bytesPerRow:4},[1,1]);resource=t.createView();
        }else throw Error('Unsupported QA binding '+JSON.stringify(d));
        entries.push({binding:d.binding,resource});
      }
      const output=upload(new Uint32Array((f.count+3)*4).fill(0xdeadbeef),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
      const rb=own(device.createBuffer({size:output.size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
      const group0=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries});
      const group1=device.createBindGroup({layout:pipeline.getBindGroupLayout(1),entries:[{binding:30,resource:{buffer:output}}]});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group0);pass.setBindGroup(1,group1);pass.dispatchWorkgroups(1);pass.end();
      encoder.copyBufferToBuffer(output,0,rb,0,rb.size);device.queue.submit([encoder.finish()]);await rb.mapAsync(GPUMapMode.READ);
      let bytes;try{bytes=Buffer.from(rb.getMappedRange().slice(0));}finally{rb.unmap();}await save('actual.bin',bytes);
      report={...checkSeededPrimary(f,bytes),adapter:adapter.info.description,errors};
    }finally{
      const error=await device.popErrorScope();if(error)errors.push(error.message);await device.queue.onSubmittedWorkDone().catch(e=>errors.push(String(e)));
      for(const r of owned.reverse())r.destroy();closing=true;device.destroy();await lost;
    }
  });await save('report.json',report);assert.deepEqual(errors,[]);
}
const[dawn,destination,child]=process.argv.slice(2);assert.ok(dawn&&destination);
if(child==='child')await run(resolve(dawn),resolve(destination));
else{const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],{deadlineMs:90000,onOutput:(n,b)=>logs[n].push(b)});
  for(const[n,parts]of Object.entries(logs))await writeFile(join(out,n+'.log'),Buffer.concat(parts));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));
  console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}

import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {buildAdaptiveReliefFieldFixture,checkAdaptiveReliefField} from './helpers/adaptive-relief-field-fixture.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

async function run(dawn,out){
  await mkdir(out);const f=await buildAdaptiveReliefFieldFixture(),save=(name,data)=>writeFile(join(out,name),
    typeof data==='string'||ArrayBuffer.isView(data)?data:JSON.stringify(data,null,2),{flag:'wx'});
  for(const [name,value]of Object.entries({source:f.source,mutant:f.mutant}))await save(name+'.wgsl',value);
  await save('points.bin',f.points);await save('uniforms.bin',f.uniforms);await save('metadata.json',f.metadata);
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);const errors=[];let result;
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),resources=[];let closing=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));const lost=device.lost.then(info=>{if(!closing)errors.push(info.message);});
    const own=r=>(resources.push(r),r),upload=(data,usage)=>{
      const b=own(device.createBuffer({size:data.byteLength,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,data);return b;
    };
    device.pushErrorScope('validation');
    try{
      const ub=upload(f.uniforms,GPUBufferUsage.UNIFORM),fb=upload(f.field,GPUBufferUsage.STORAGE),ib=upload(f.points,GPUBufferUsage.STORAGE);
      const output=upload(new Uint32Array((f.count+3)*4).fill(0xdeadbeef),GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
      const rb=own(device.createBuffer({size:output.size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ})),planes={};
      for(const [name,code]of [['actual',f.source],['biased-output-control',f.mutant]]){
        const module=device.createShaderModule({code}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
        await save(name+'-diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
        const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaAdaptiveReliefField'}});
        const group=(index,entries)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(index),entries:entries.map(([binding,buffer])=>({binding,resource:{buffer}}))});
        device.queue.writeBuffer(output,0,new Uint32Array((f.count+3)*4).fill(0xdeadbeef));
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);
        pass.setBindGroup(0,group(0,[[0,ub],[18,fb]]));pass.setBindGroup(1,group(1,[[30,ib],[31,output]]));
        pass.dispatchWorkgroups(Math.ceil(f.count/64));pass.end();encoder.copyBufferToBuffer(output,0,rb,0,rb.size);device.queue.submit([encoder.finish()]);
        await rb.mapAsync(GPUMapMode.READ);let bytes;try{bytes=Buffer.from(rb.getMappedRange().slice(0));}finally{rb.unmap();}
        await save(name+'.bin',bytes);planes[name]=checkAdaptiveReliefField(f,bytes);
      }
      assert.equal(planes['biased-output-control'].sampledFieldAccepted,false);assert.deepEqual(errors,[]);
      result={planes,adapter:adapter.info.description,errors,replacementAccepted:false};
    }finally{
      const error=await device.popErrorScope();if(error)errors.push(error.message);
      await device.queue.onSubmittedWorkDone().catch(e=>errors.push(String(e)));for(const r of resources.reverse())r.destroy();closing=true;device.destroy();await lost;
    }
  });
  await save('report.json',result);assert.deepEqual(errors,[]);assert.equal(result.planes.actual.sampledFieldAccepted,true);
}
const [dawn,destination,child]=process.argv.slice(2);assert.ok(dawn&&destination);
if(child==='child')await run(resolve(dawn),resolve(destination));
else{
  const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
    {deadlineMs:90000,onOutput:(name,data)=>logs[name].push(data)});
  for(const[name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}

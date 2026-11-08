import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createPlanarOpticalSourceWGSL} from '../shaders/webgpu/planar-optical-source.mjs';
import {loadPlanarOpticalCases} from './helpers/planar-optical-cases.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export async function run([dawn,output]) {
  assert.ok(isAbsolute(dawn)&&isAbsolute(output));await mkdir(output);
  const pins={},sha=b=>createHash('sha256').update(b).digest('hex');
  const save=async(name,value)=>{const b=Buffer.from(value.buffer??value,value.byteOffset??0,value.byteLength??value.length);
    await writeFile(join(output,name),b,{flag:'wx'});pins[name]={file:name,compressed:false,bytes:b.length,storedBytes:b.length,sha256:sha(b),storedSha256:sha(b)};};
  const fixture=await loadPlanarOpticalCases(),{cases}=fixture;
  const words=new Float32Array(cases.length*28);cases.forEach((c,i)=>words.set(c.words,i*28));
  await save('cases.json',Buffer.from(JSON.stringify(cases.map(({label,valid,virtualRelative})=>({label,valid,virtualRelative})))));
  await save('inputs.bin',words);
  const code=createPlanarOpticalSourceWGSL()+`
@group(0) @binding(0) var<storage,read> paths:array<PlanarOpticalPath>;
@group(0) @binding(1) var<storage,read_write> results:array<PlanarOpticalSource>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
 if(gid.x>=arrayLength(&paths)||gid.x>=arrayLength(&results)){return;}
 results[gid.x]=planarOpticalSource(paths[gid.x]);
}`;
  await save('shader.wgsl',Buffer.from(code));
  for(const path of ['tools/planar-optical-source-gpu.mjs','tools/helpers/planar-optical-cases.mjs','shaders/webgpu/planar-optical-source.mjs'])
    await save('source-'+path.replaceAll('/','__')+'.txt',await readFile(new URL('../'+path,import.meta.url)));
  const api=await import(pathToFileURL(dawn).href);Object.assign(globalThis,api.globals);
  const report=await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance',forceFallbackAdapter:false});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),resources=[],errors=[];let closing=false;
    const onError=e=>errors.push(e.error.message);device.addEventListener('uncapturederror',onError);
    device.lost.then(info=>{if(!closing||info.reason!=='destroyed')errors.push(info.message);});
    const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});resources.push(b);return b;};
    let scoped=false;
    try {
      device.pushErrorScope('validation');scoped=true;
      const input=buffer(words.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
      const out=buffer(cases.length*32,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
      const read=buffer(out.size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      device.queue.writeBuffer(input,0,words);
      const module=device.createShaderModule({code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:out}}]});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);
      pass.dispatchWorkgroups(Math.ceil(cases.length/64));pass.end();encoder.copyBufferToBuffer(out,0,read,0,out.size);
      device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
      const error=await device.popErrorScope();scoped=false;assert.equal(error,null,error?.message);assert.deepEqual(errors,[]);
      await read.mapAsync(GPUMapMode.READ);let raw;try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
      await save('outputs.bin',raw);
      let maxPositionError=0,maxDepthError=0,valid=0,rejected=0;
      for(const [i,c] of cases.entries()) {
        const at=i*32,value=[0,1,2,3].map(j=>raw.readFloatLE(at+j*4)),flag=raw.readFloatLE(at+16);
        assert.equal(flag,c.valid?1:0,c.label);
        if(!c.valid){assert.ok(raw.subarray(at,at+32).every(v=>v===0),c.label);rejected++;continue;}
        valid++;const positionError=Math.hypot(...value.slice(0,3).map((v,j)=>v-c.virtualRelative[j]));
        const depthError=Math.abs(value[3]-Math.hypot(...c.virtualRelative));
        assert.ok(positionError<.0002,c.label+': virtual source position');assert.ok(depthError<.0002,c.label+': radial focus distance');
        maxPositionError=Math.max(maxPositionError,positionError);maxDepthError=Math.max(maxDepthError,depthError);
      }
      return {executionPassed:true,cases:cases.length,actualPlanarPaths:fixture.eligible,valid,rejected,maxPositionError,maxDepthError,errors,
        adapter:Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]])),
        ordinaryAccepted:false,qualityAccepted:false,performanceAccepted:false,
        scope:'Finite one-bounce canonical mirror unfolding on caller-certified fixed planes. Not curved/rough optics, finite-face visibility, completed DOF, native or FPS.'};
    } finally {
      try{await device.queue.onSubmittedWorkDone();if(scoped)await device.popErrorScope();}finally{
        resources.forEach(b=>b.destroy());closing=true;device.destroy();device.removeEventListener('uncapturederror',onError);
      }
    }
  });
  await writeFile(join(output,'report.json'),JSON.stringify({...report,pins},null,2),{flag:'wx'});return report;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await run(process.argv.slice(2));

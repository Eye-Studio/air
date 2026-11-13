import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export async function run([dawn,out,sourceFile='rhi/webgpu-scene-buffers.js']){
  await mkdir(out);const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  return withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),buffers=[],writes=[],errors=[],records=[];
    const disabled=new Float32Array(4),window={EngineCharacterRayLod:{MAX_TRIS:8192,FLOATS_PER_TRI:16},
      EngineTerrainGpuPacket:{CAPACITY_BYTES:16,pack:()=>disabled,packDisabled:()=>disabled,
        createUploadState:()=>({update(_p,_o,_r,upload){upload(disabled);},stats:()=>({})})},
      EngineWaterGpuPacket:{CAPACITY_BYTES:16,pack:()=>disabled,packDisabled:()=>disabled}};
    const proxy={createBuffer(desc){const b=device.createBuffer({...desc,usage:desc.usage|GPUBufferUsage.COPY_SRC});buffers.push(b);return b;},
      queue:{writeBuffer(buffer,offset,data){writes.push({buffer,bytes:data.byteLength,offset});device.queue.writeBuffer(buffer,offset,data);}}};
    const source=await readFile(sourceFile,'utf8');
    vm.runInNewContext(source,{window,Float32Array,GPUBufferUsage});
    const owner=window.EngineWebGPUSceneBuffers.createWebGPUSceneBuffers(proxy,{maxSpheres:1,maxBoxes:1,maxLineLights:1});
    const byteLength=(8192*16+24*8)*4,read=device.createBuffer({size:byteLength,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    buffers.push(read);device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    let closing=false;device.lost.then(info=>{if(!closing)errors.push(info.message);});
    const watchdog=setTimeout(()=>device.destroy(),30000);
    try{
      device.pushErrorScope('validation');
      const tri={triCount:1,data:new Float32Array(16).fill(3)};
      for(const [name,payload,expectedWrites]of [['initial-empty',null,0],['active',tri,1],['mutated',tri,1],['removed',null,1],['repeated-empty',null,0]]){
        if(name==='mutated')tri.data[0]=7;
        writes.length=0;owner.setScene({}, {sphereCount:0,renderOrigin:[0,0,0],characterTris:payload});
        const uploads=writes.filter(w=>w.buffer===owner.characterBuffer);
        assert.equal(uploads.length,expectedWrites);
        const encoder=device.createCommandEncoder();encoder.copyBufferToBuffer(owner.characterBuffer,0,read,0,byteLength);
        device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();await read.mapAsync(GPUMapMode.READ);
        let raw;try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
        for(let i=0;i<byteLength/4;i++)assert.equal(raw.readFloatLE(i*4),payload&&i<16?tri.data[i]:0,name+' word '+i);
        await writeFile(join(out,name+'.bin'),raw);
        records.push({name,uploads:uploads.length,bytes:uploads.reduce((s,w)=>s+w.bytes,0),verifiedBytes:raw.length});
      }
      const validation=await device.popErrorScope();if(validation)errors.push(validation.message);assert.deepEqual(errors,[]);
      const report={passed:true,records,errors,adapter:adapter.info.device,
        scope:'Actual legacy prefix GPU bytes and upload suppression only. COPY_SRC added for QA readback; no engine FPS/frame image/native acceptance.'};
      await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));await writeFile(join(out,'scene-buffers.js'),source);
      await writeFile(join(out,'tool.mjs'),await readFile(new URL('./empty-character-upload-gpu.mjs',import.meta.url)));return report;
    }finally{
      clearTimeout(watchdog);try{await device.queue.onSubmittedWorkDone();}finally{closing=true;for(const b of buffers)b.destroy();device.destroy();}
    }
  });
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv.slice(2)).then(r=>console.log({passed:r.passed,records:r.records,errors:r.errors}))
    .catch(e=>{console.error(e);process.exitCode=1;});

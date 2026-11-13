import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {observeQueueHeartbeat} from './helpers/queue-heartbeat.mjs';

const sequence=['skip','upload','upload','skip','skip','upload'];
export async function run([dawn,out]){
  await mkdir(out);const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  return withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),size=525056,payload=new Float32Array(size/4),errors=[],cohorts=[];
    const source=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});
    const target=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC});
    const read=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    let closing=false;device.lost.then(info=>{if(!closing)errors.push(info.message);});
    const watchdog=setTimeout(()=>device.destroy(),30000);
    try{
      device.pushErrorScope('validation');
      for(const [index,role]of sequence.entries()){
        const frames=[];
        for(let i=0;i<128;i++){
          const encoder=device.createCommandEncoder();encoder.copyBufferToBuffer(source,0,target,0,size);
          const start=performance.now();
          if(role==='upload')device.queue.writeBuffer(source,0,payload);
          device.queue.submit([encoder.finish()]);const submitMs=performance.now()-start;
          const heartbeat=await observeQueueHeartbeat({wait:()=>device.queue.onSubmittedWorkDone()});
          frames.push({index:i,submitMs,completionMs:performance.now()-start,uploadBytes:role==='upload'?size:0,heartbeat});
          await new Promise(resolve=>setTimeout(resolve,2));
        }
        const encoder=device.createCommandEncoder();encoder.copyBufferToBuffer(target,0,read,0,size);
        device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();await read.mapAsync(GPUMapMode.READ);
        let raw;try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
        assert.ok(raw.every(v=>v===0),'same zero-valued bytes in both roles');
        await writeFile(join(out,'cohort-'+index+'.bin'),raw);cohorts.push({index,role,frames});
      }
      const validation=await device.popErrorScope();if(validation)errors.push(validation.message);assert.deepEqual(errors,[]);
      const report={diagnosticOnly:true,sequence,warmFrames:8,measuredFrames:120,size,cohorts,errors,
        scope:'Zero-buffer copy control with/without repeated upload and heartbeat instrumentation. No engine shaders, FPS, cost qualification or proof of actual-frame stall cause.'};
      await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));
      await writeFile(join(out,'tool.mjs'),await readFile(new URL('./character-upload-queue-gpu.mjs',import.meta.url)));
      await writeFile(join(out,'heartbeat.mjs'),await readFile(new URL('./helpers/queue-heartbeat.mjs',import.meta.url)));
      return {frames:cohorts.reduce((n,c)=>n+c.frames.length,0),errors,
        cohorts:cohorts.map(c=>({role:c.role,maximumWaitMs:Math.max(...c.frames.slice(8).map(f=>f.heartbeat.waitMs))}))};
    }finally{
      clearTimeout(watchdog);try{await device.queue.onSubmittedWorkDone();}finally{closing=true;read.destroy();target.destroy();source.destroy();device.destroy();}
    }
  });
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv.slice(2)).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});

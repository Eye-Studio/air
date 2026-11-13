import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export async function run([dawn,out]){
  await mkdir(out);const api=await import(pathToFileURL(resolve(dawn)).href);
  Object.assign(globalThis,api.globals);
  return withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});
    assert.ok(adapter&&!adapter.info.isFallbackAdapter&&adapter.features.has('timestamp-query'));
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query']}),errors=[],records=[];
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const texture=device.createTexture({size:[1024,1024],format:'rgba8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT});
    const view=texture.createView(),queries=device.createQuerySet({type:'timestamp',count:2});
    const resolved=device.createBuffer({size:256,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC});
    const read=device.createBuffer({size:256,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
    let heartbeat=null,closing=false;
    device.lost.then(info=>{if(!closing)errors.push(info.message);});
    const watchdog=setTimeout(()=>device.destroy(),30000);
    try{
      device.pushErrorScope('validation');
      for(let index=0;index<512;index++){
        const encoder=device.createCommandEncoder();
        const pass=encoder.beginRenderPass({colorAttachments:[{view,loadOp:'clear',storeOp:'store',
          clearValue:{r:0,g:0,b:0,a:1}}],timestampWrites:{querySet:queries,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}});
        pass.end();encoder.resolveQuerySet(queries,0,2,resolved,0);encoder.copyBufferToBuffer(resolved,0,read,0,16);
        const start=performance.now();let last=start,maxGap=0,beats=0;
        heartbeat=setInterval(()=>{const now=performance.now();maxGap=Math.max(maxGap,now-last);last=now;beats++;},1);
        try{
          device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
          const completed=performance.now();maxGap=Math.max(maxGap,completed-last);
          clearInterval(heartbeat);heartbeat=null;
          await read.mapAsync(GPUMapMode.READ);
          let timestamps;try{timestamps=BigUint64Array.from(new BigUint64Array(read.getMappedRange(),0,2));}finally{read.unmap();}
          assert.ok(timestamps[1]>=timestamps[0]);
          records.push({index,waitMs:completed-start,gpuMs:Number(timestamps[1]-timestamps[0])/1e6,
            heartbeatCount:beats,maximumObservedHeartbeatGapMs:maxGap});
        }finally{if(heartbeat){clearInterval(heartbeat);heartbeat=null;}}
        await new Promise(resolve=>setTimeout(resolve,2));
      }
      const validation=await device.popErrorScope();if(validation)errors.push(validation.message);
      assert.deepEqual(errors,[]);
      const report={diagnosticOnly:true,adapter:adapter.info.device,errors,records,
        scope:'Tiny timestamped render clear plus host heartbeat. No engine shaders, ordinary FPS, causal scheduler proof or cost acceptance.'};
      await writeFile(join(out,'report.json'),JSON.stringify(report,null,2));
      await writeFile(join(out,'source.mjs'),await readFile(new URL('./queue-responsiveness-gpu.mjs',import.meta.url)));
      return {records:records.length,maximumWaitMs:Math.max(...records.map(r=>r.waitMs)),errors};
    }finally{
      if(heartbeat)clearInterval(heartbeat);clearTimeout(watchdog);
      try{await device.queue.onSubmittedWorkDone();}finally{closing=true;read.destroy();resolved.destroy();queries.destroy();texture.destroy();device.destroy();}
    }
  });
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
  run(process.argv.slice(2)).then(console.log).catch(e=>{console.error(e);process.exitCode=1;});

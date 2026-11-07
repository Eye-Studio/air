import { readFile, writeFile, stat } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadSkyQueryFixture } from './sky-query-fixture.mjs';
import { buildBodyQueryStage } from '../shaders/webgpu/body-query-stage.mjs';
import { buildBodyQueryRangeStage } from './body-query-profile-stage.mjs';
import { requiredLimits, dawnCreateOptions } from './dawn-capture-compile.mjs';
import { withDawnRuntime } from './dawn-runtime-owner.mjs';
import { cleanupReliefCoreGridDevice } from './relief-core-grid-dawn.mjs';
import { coreGridPoison } from './relief-core-grid-cases.mjs';
import { analyzeBodyQueryProfile } from './body-query-profile-readback.mjs';
import { startGpuClockObserver } from './gpu-clock-observer.mjs';
import { analyzeContinuousBodyQueries } from './body-query-continuous-readback.mjs';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (ok, text) => { if (!ok) throw Error('Body query profile: ' + text); };
export async function main(args) {
  const continuous=args.length===7&&args[6]==='--continuous';
  check(args.length === 6||continuous,'Six pinned wrapper arguments and optional --continuous required');
  const [capture,original,rayDump,modulePath,output,queriesPath] = args;
  check(isAbsolute(modulePath) && isAbsolute(output) && (await stat(output)).isDirectory(),'Local output/module required');
  const queryInfo=await stat(queriesPath);check(queryInfo.isFile()&&queryInfo.size===11463*32,'Bounded exact query file required');
  const queries = await readFile(queriesPath);
  check(queries.length === 11463*32 && sha(queries) === '0e5bf8313afa3be9d67baf5dfd1f285f56fcfed5f4af957571539c9cdfc0d82d','Verified complete Prepare-query interface required');
  const expected = gunzipSync(await readFile(new URL('../docs/evidence/body-query-runtime-20261106/body-query-runtime-artifacts-20261106/queued-roots.bin.gz',import.meta.url)),{maxOutputLength:65536*4});
  check(sha(expected) === '0437efddd1601369ce2b47914124049f228e7bc14c2576ae0935bb5e29d8ed36' && expected.length === 11463*4,'Pinned independent reference roots required');
  const {published,selector} = await loadSkyQueryFixture(capture,original,rayDump);
  const direct = buildBodyQueryStage(published.stage.code,selector,published.stage.bindGroups);
  check(sha(Buffer.from(direct.code)) === '69a59569559cfde237529e48cd6511d69e5555a3f2296f754e8347087009b2cc','Audited unchanged root stage required');
  const ranged = buildBodyQueryRangeStage(direct,selector);
  const stages = continuous?{direct}:{direct,ranged}, count = queries.length/32, batchSize = 512;
  const ranges = Array.from({length:Math.ceil(count/batchSize)},(_,i)=>({first:i*batchSize,count:Math.min(batchSize,count-i*batchSize)}));
  const artifacts=[],errors=[],cleanupErrors=[],owned=[];
  const save=async(name,bytes)=>{await writeFile(join(output,name),bytes,{flag:'wx'});artifacts.push({name,bytes:bytes.length,sha256:sha(bytes)});};
  await save('queries.bin',queries);await save('expected.bin',expected);await save('stages.json',Buffer.from(JSON.stringify(stages)+'\n'));
  const api=await import(pathToFileURL(modulePath).href);Object.assign(globalThis,api.globals);
  return withDawnRuntime(api.create(dawnCreateOptions('d3d12')),async gpu=>{
    const adapter=await gpu.requestAdapter({forceFallbackAdapter:false,powerPreference:'high-performance'});
    check(adapter?.info?.isFallbackAdapter===false && adapter.features.has('timestamp-query'),'Hardware timestamp-query adapter required');
    const adapterInfo=Object.fromEntries(['vendor','device','description','isFallbackAdapter'].map(k=>[k,adapter.info[k]]));
    const device=await adapter.requestDevice({requiredLimits:requiredLimits(ranged,adapter.limits),requiredFeatures:['timestamp-query']});
    let destroying=false,analysis=null,clockObservation=null,hostQueueFenceMs=null;const pipelineMs={},hostPhases=[];
    const clockObserver=startGpuClockObserver();
    const lost=device.lost.then(info=>{if(!(destroying&&info.reason==='destroyed'))errors.push(info.message);});
    const uncaptured=e=>errors.push(e.error?.message||String(e));device.addEventListener('uncapturederror',uncaptured);device.pushErrorScope('validation');
    const buffer=(size,usage,bytes)=>{const b=device.createBuffer({size,usage});owned.push(b);if(bytes)device.queue.writeBuffer(b,0,bytes);return b;};
    try {
      const sceneBuffers=new Map(),pipelines={};
      for(const [name,stage]of Object.entries(stages)) {
        const layouts=stage.bindGroups.map(g=>device.createBindGroupLayout(g));
        const module=device.createShaderModule({code:stage.code}),info=await module.getCompilationInfo();
        check(!info.messages.some(m=>m.type==='error'),name+': '+JSON.stringify(info.messages.map(m=>({type:m.type,message:m.message,line:m.lineNum}))));
        const start=performance.now();
        const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:stage.entryPoint}});
        pipelineMs[name]=performance.now()-start;
        const groups=stage.bindGroups.slice(0,3).map((g,i)=>device.createBindGroup({layout:layouts[i],entries:g.entries.map(e=>{
          const key=`group${i}:${e.binding}`;
          if(!sceneBuffers.has(key)) {
            const bytes=published.buffers.get(key);check(bytes,'Captured immutable source binding required');
            sceneBuffers.set(key,buffer(bytes.length,(e.buffer.type==='uniform'?GPUBufferUsage.UNIFORM:GPUBufferUsage.STORAGE)|GPUBufferUsage.COPY_DST,bytes));
          }
          return {binding:e.binding,resource:{buffer:sceneBuffers.get(key)}};
        })}));pipelines[name]={pipeline,layouts,groups};
      }
      const requests=buffer(queries.length,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,queries);
      const size=(count+4)*4;
      const outputNames=continuous?Array.from({length:64},(_,i)=>'repeat-'+i):['warm','before','fullRange','ranges','after'];
      const roots=Object.fromEntries(outputNames.map(k=>[k,buffer(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST,coreGridPoison(size))]));
      const passes=continuous?outputNames.map(name=>({name,stage:'direct',output:name,first:0,count})):[...Array.from({length:8},(_,i)=>({name:'warm-'+i,stage:'direct',output:'warm',first:0,count})),{name:'before',stage:'direct',first:0,count},
        {name:'full-range',stage:'ranged',output:'fullRange',first:0,count},
        ...ranges.map((r,i)=>({name:'range-'+i,stage:'ranged',output:'ranges',...r})),{name:'after',stage:'direct',first:0,count}];
      const querySet=device.createQuerySet({type:'timestamp',count:passes.length*2});owned.push(querySet);
      const timeBytes=passes.length*16,resolve=buffer(continuous?timeBytes:16,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC);
      const timeRead=buffer(timeBytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const continuousEncoder=continuous?device.createCommandEncoder():null;
      for(const [i,row]of passes.entries()){
        const encoder=continuousEncoder??device.createCommandEncoder();
        const p=pipelines[row.stage],entries=[{binding:0,resource:{buffer:requests}},{binding:1,resource:{buffer:roots[row.output??row.name]}}];
        if(row.stage==='ranged') {
          const bytes=Buffer.alloc(16);[row.first,row.count,count,0].forEach((v,k)=>bytes.writeUInt32LE(v,k*4));
          entries.push({binding:2,resource:{buffer:buffer(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,bytes)}});
        }
        const pass=encoder.beginComputePass({timestampWrites:{querySet,beginningOfPassWriteIndex:i*2,endOfPassWriteIndex:i*2+1}});
        pass.setPipeline(p.pipeline);p.groups.forEach((g,k)=>pass.setBindGroup(k,g));
        pass.setBindGroup(3,device.createBindGroup({layout:p.layouts[3],entries}));pass.dispatchWorkgroups(Math.ceil(row.count/64));pass.end();
        if(!continuous){
          encoder.resolveQuerySet(querySet,i*2,2,resolve,0);encoder.copyBufferToBuffer(resolve,0,timeRead,i*16,16);
          const command=encoder.finish(),submittedMs=performance.now();
          device.queue.submit([command]);await device.queue.onSubmittedWorkDone();
          const completedMs=performance.now();hostPhases.push({name:row.name,submittedMs,completedMs,queueFenceMs:completedMs-submittedMs});
        }
      }
      if(continuous){
        continuousEncoder.resolveQuerySet(querySet,0,passes.length*2,resolve,0);
        continuousEncoder.copyBufferToBuffer(resolve,0,timeRead,0,timeBytes);
        const command=continuousEncoder.finish(),submittedMs=performance.now();
        device.queue.submit([command]);await device.queue.onSubmittedWorkDone();
        const completedMs=performance.now();hostQueueFenceMs=completedMs-submittedMs;
        hostPhases.push({name:'continuous-64',submittedMs,completedMs,queueFenceMs:hostQueueFenceMs});
      }
      const encoder=device.createCommandEncoder();
      const readbacks=Object.fromEntries(Object.keys(roots).map(k=>[k,buffer(size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ)]));
      for(const [name,b]of Object.entries(readbacks))encoder.copyBufferToBuffer(roots[name],0,b,0,size);
      device.queue.submit([encoder.finish()]);await device.queue.onSubmittedWorkDone();
      const read=async b=>{await b.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(new Uint8Array(b.getMappedRange()));b.unmap();return bytes;};
      const outputs={};for(const [name,b]of Object.entries(readbacks)){outputs[name]=await read(b);await save(name+'-roots.bin',outputs[name]);}
      const timing=await read(timeRead);await save('timestamps.bin',timing);await save('passes.json',Buffer.from(JSON.stringify(passes)+'\n'));
      await save('host-phases.json',Buffer.from(JSON.stringify(hostPhases)+'\n'));
      analysis=continuous?analyzeContinuousBodyQueries({expected,outputs:outputNames.map(k=>outputs[k]),timing,hostQueueFenceMs})
        :analyzeBodyQueryProfile({queries,expected,outputs,timing,passes,batchSize});
      const zero=Buffer.from(queries);for(let i=0;i<count;i++)zero.fill(0,i*32+16,i*32+28);await save('zero-queries.bin',zero);
      for(const [label,input,omitted]of [['zero',zero,false],['omitted',queries,true]]){
        const result=buffer(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST,coreGridPoison(size));
        const inputBuffer=buffer(input.length,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST,input),e=device.createCommandEncoder(),p=pipelines.direct;
        if(!omitted){const pass=e.beginComputePass();pass.setPipeline(p.pipeline);p.groups.forEach((g,i)=>pass.setBindGroup(i,g));
          pass.setBindGroup(3,device.createBindGroup({layout:p.layouts[3],entries:[{binding:0,resource:{buffer:inputBuffer}},{binding:1,resource:{buffer:result}}]}));pass.dispatchWorkgroups(Math.ceil(count/64));pass.end();}
        const r=buffer(size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);e.copyBufferToBuffer(result,0,r,0,size);device.queue.submit([e.finish()]);await device.queue.onSubmittedWorkDone();
        const bytes=await read(r);await save(label+'-roots.bin',bytes);
        check(bytes.subarray(count*4).equals(coreGridPoison(16)),'Control tail changed');
        if(omitted)check(bytes.equals(coreGridPoison(size)),'Omitted dispatch changed poison');
        else for(let i=0;i<count;i++)check(bytes.readFloatLE(i*4)===-1,'Zero direction was not a miss');
      }
    }catch(error){errors.push(String(error));}
    finally{
      try{clockObservation=await clockObserver.stop();await save('clock-observations.json',Buffer.from(JSON.stringify(clockObservation)+'\n'));}
      catch(error){cleanupErrors.push('Clock observer: '+String(error));}
      const cleanup=await cleanupReliefCoreGridDevice({device,owned,lost,uncaptured,beginDestroy:()=>{destroying=true;}});errors.push(...cleanup.errors);cleanupErrors.push(...cleanup.cleanupErrors);
    }
    const timingConsistency=analysis&&!continuous?hostPhases.map((phase,i)=>({name:phase.name,hostQueueFenceMs:phase.queueFenceMs,gpuMs:analysis.rows[i].gpuMs,
      gpuExceedsHostMs:analysis.rows[i].gpuMs===null?null:Math.max(0,analysis.rows[i].gpuMs-phase.queueFenceMs)})):null;
    const report={ok:errors.length===0&&cleanupErrors.length===0,errors,cleanupErrors,adapterInfo,pipelineMs,analysis,artifacts,timingConsistency,
      serializedSubmissions:true,continuous,singleWorkloadSubmission:continuous,performanceAccepted:false,ordinaryAccepted:false,
      scope:continuous?'64 unchanged complete retained tile workloads in one submission, not complete frame/FPS':
        'Full ordered active Prepare-query set from one retained tile; full and ranged passes individually fenced; timestamp span includes submission gaps, not complete frame/FPS'};
    await writeFile(join(output,'report.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});console.log(JSON.stringify({...report,artifacts:undefined}));return report;
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main(process.argv.slice(2)).then(r=>{if(!r.ok)process.exitCode=1;}).catch(e=>{console.error(e);process.exitCode=1;});

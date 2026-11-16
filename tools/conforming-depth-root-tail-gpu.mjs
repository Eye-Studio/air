import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {CONFORMING_ROOT_TAIL_ABI as ABI,loadConformingDepthRootTailFixture,createConformingDepthRootTailProgram,
  verifyConformingDepthRootTail} from './helpers/conforming-depth-root-tail.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export async function conformingDepthRootTailFixture(){
  const data=loadConformingDepthRootTailFixture(),h=await loadRayTransport('direct');
  vm.runInNewContext(await readFile(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),{window:h.window});
  const program=createConformingDepthRootTailProgram(data.source,h.window.EngineWgslModuleSelector,h.window.EngineWebGPUProPipelines.getProResourceContracts());
  return {...data,program};
}

async function run(dawn,destination){
  const out=resolve(destination);await mkdir(out);
  const report={passed:false,errors:[],cleanupErrors:[],dispatches:0,rootPrefixReruns:0,scalarReruns:0,fieldProbeReruns:0,
    cpuSourceQueries:0,restorationRuns:0,preparationRuns:0,firstRootCertified:false,meshCertified:false,qualityAccepted:false,
    performanceAccepted:false,runtimeActivated:false,
    scope:'One saved-state continuation chunk for four pending rays; four completed hits are immutable controls. No initial traversal, mesh-start, field probes, retry owner or general terrain qualification.'};
  const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const progress=(phase,label)=>writeFile(join(out,'progress.json'),JSON.stringify({phase,label}));let failure=null;
  try{
    await progress('fixture','tracked-prefix-and-pinned-depth');const data=await conformingDepthRootTailFixture();
    report.provenance={...data.provenance,...data.tailProvenance};report.previousCounts=data.previousCounts;report.records=data.records;report.abi=ABI;
    for(const [n,v]of Object.entries({'original.wgsl':data.source,'tail.wgsl':data.program.code,'tail-layout.json':data.program.bindGroups,
      'uniform.bin':data.uniform,'field.bin':data.field,'pixels.bin':data.inputs,'previous-states.bin':data.states,
      'previous-output-seed.bin':data.previousOutput,'previous-report.json':data.previousReceipt}))await save(n,v);
    for(const path of ['tools/conforming-depth-root-tail-gpu.mjs','tools/helpers/conforming-depth-root-tail.mjs','shaders/webgpu/relief-root-continuation.mjs'])
      await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
    report.ownership='Private immutable original packet/camera/pixel/prefix-state uploads made once, with no RHI acquisition.';
    const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
    await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
      await progress('adapter','nonfallback');const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
      report.adapter=Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]]));
      await progress('device','request');const device=await adapter.requestDevice(),owned=[];let scoped=false,closing=false,primary=null;
      device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.lost.then(info=>{if(!closing||info.reason!=='destroyed')report.errors.push(info.message);});
      try{
        device.pushErrorScope('validation');scoped=true;
        const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
        const buffer=(value,usage=storage)=>{
          const size=typeof value==='number'?value:value.byteLength;assert.ok(size<=device.limits.maxBufferSize);
          const b=device.createBuffer({size,usage});owned.push(b);if(typeof value!=='number')device.queue.writeBuffer(b,0,value);return b;
        };
        const uniform=buffer(data.uniform,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),field=buffer(data.field),previous=buffer(data.states),pixels=buffer(data.inputs);
        const next=buffer(8*96),guards=buffer(8*16),read=buffer(8*112,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
        const resources=new Map([['0:0',uniform],['0:18',field],['3:0',previous],['3:1',next],['3:2',pixels],['3:3',guards]]);
        const layouts=data.program.bindGroups.map(d=>device.createBindGroupLayout(d)),groups=data.program.bindGroups.map((d,g)=>device.createBindGroup({layout:layouts[g],entries:d.entries.map(e=>{
          const b=resources.get(g+':'+e.binding);assert.ok(b);return {binding:e.binding,resource:{buffer:b}};
        })}));
        await progress('module','single-tail');const module=device.createShaderModule({label:'conforming-saved-root-tail',code:data.program.code});
        await progress('module-validation','single-tail');const info=await module.getCompilationInfo();
        await save('compilation.json',info.messages.map(m=>({type:m.type,message:m.message})));assert.ok(!info.messages.some(m=>m.type==='error'));
        await progress('pipeline','single-tail');const pipeline=await device.createComputePipelineAsync({label:'conforming-saved-root-tail',
          layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:data.program.entryPoint}});
        device.queue.writeBuffer(next,0,new Uint32Array(8*96/4).fill(0x7fc01234));device.queue.writeBuffer(guards,0,new Uint32Array(8*16/4).fill(0xffffffff));
        await progress('dispatch','one-1024-step-chunk');const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass({label:'conforming-saved-root-tail'});
        pass.setPipeline(pipeline);groups.forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(1,1,1);pass.end();
        encoder.copyBufferToBuffer(next,0,read,0,8*96);encoder.copyBufferToBuffer(guards,0,read,8*96,8*16);
        device.queue.submit([encoder.finish()]);report.dispatches++;
        await progress('readback','states-and-admission');await read.mapAsync(GPUMapMode.READ);
        let raw;try{raw=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
        const stateBytes=raw.subarray(0,8*96),guardBytes=raw.subarray(8*96);
        await save('next-states.bin',stateBytes);await save('guards.bin',guardBytes);
        report.nextStateSHA256=sha(stateBytes);report.guardSHA256=sha(guardBytes);
        report.result=verifyConformingDepthRootTail(data.states,stateBytes,guardBytes);
        report.result.records.forEach((r,i)=>{r.pixel=data.records[i];r.candidateMinusTailHit=r.status==='hit'?data.records[i].candidate-r.result:null;});
      }catch(error){primary=error;}
      finally{
        try{await progress('cleanup','fence');await device.queue.onSubmittedWorkDone();report.fenced=true;}catch(error){report.cleanupErrors.push(String(error));}
        if(scoped)try{const e=await device.popErrorScope();scoped=false;if(e)report.errors.push(e.message);}catch(error){report.cleanupErrors.push(String(error));}
        report.buffersDestroyed=0;for(const b of owned.reverse())try{if(b.mapState==='mapped')b.unmap();b.destroy();report.buffersDestroyed++;}catch(error){report.cleanupErrors.push(String(error));}
        closing=true;try{device.destroy();}catch(error){report.cleanupErrors.push(String(error));}
      }
      if(primary)throw primary;assert.deepEqual(report.errors,[]);assert.deepEqual(report.cleanupErrors,[]);
    });
    report.passed=true;
  }catch(error){failure=error;report.failure=String(error?.stack??error);}
  finally{await save('report.json',report);}
  if(failure)throw failure;
  console.log(JSON.stringify({passed:true,before:report.result.before,after:report.result.after,dispatches:report.dispatches,
    firstRootCertified:false,meshCertified:false,qualityAccepted:false,performanceAccepted:false}));
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [dawn,destination,child]=process.argv.slice(2);assert.ok(dawn&&destination,'Dawn and NEW output directory required');
  if(child==='child')await run(dawn,destination);
  else{
    const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
      {deadlineMs:ABI.deadlineMs,onOutput(n,b){logs[n].push(b);}});
    for(const [n,parts]of Object.entries(logs))await writeFile(join(out,n+'.log'),Buffer.concat(parts));
    await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}

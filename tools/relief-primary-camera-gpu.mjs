import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {loadAuthenticatedCapture} from '../tests/helpers/authenticated-capture.mjs';
import {loadHeadlessRhiHost} from './helpers/headless-rhi-host.mjs';
import {createReliefPrimaryTailModules} from '../shaders/webgpu/relief-primary-tail.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {summarizeMs} from './rocket-idle-cpu-profile.mjs';
const roundControl=process.env.AIR_RELIEF_ROUND_CONTROL==='1';
assert.ok(process.env.AIR_RELIEF_ROUND_CONTROL===undefined||['0','1'].includes(process.env.AIR_RELIEF_ROUND_CONTROL));

async function run(dawn,destination){
  const out=resolve(destination);await mkdir(out);
  const save=(p,v)=>writeFile(join(out,p),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const roots=loadAuthenticatedCapture('docs/evidence/relief-root-context-20261111');
  const main=loadAuthenticatedCapture('docs/evidence/relief-primary-tail-single-20261111');
  const pair=loadAuthenticatedCapture('docs/evidence/rocket-primary-parent-paired-20261111');
  const input=p=>roots.file('seeded','probe/'+p);
  const states=input('v0-1024.bin'),indices=[];
  for(let i=0;i<10240;i++)if(states.readUInt32LE(i*96+80)===0)indices.push(i);
  assert.equal(indices.length,930);
  const initial=Buffer.alloc(16+(indices.length+7)*112);
  initial.writeUInt32LE(indices.length,0);initial.writeUInt32LE(indices.length,8);
  for(const [slot,i]of indices.entries()){
    const at=16+slot*112;initial.writeUInt32LE(i%512,at);initial.writeUInt32LE(156+Math.floor(i/512),at+4);
    initial.writeUInt32LE(7,at+8);states.copy(initial,at+16,i*96,(i+1)*96);
  }
  initial.fill(0xa1,16+indices.length*112);
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const host=await loadHeadlessRhiHost({sourceRoot:resolve('.air-agents/rocket-primary-parent-candidate-20261111'),globals:api.globals,
    gpu:{requestAdapter:async()=>{throw Error('No RHI device');},getPreferredCanvasFormat:()=> 'rgba8unorm'}});
  const context={window:{}};vm.runInNewContext(await readFile('shaders/webgpu/wgsl-module-selector.js','utf8'),context);
  const selector=context.window.EngineWgslModuleSelector,contracts=host.window.EngineWebGPUProPipelines.getProResourceContracts();
  const record=pair.json('paired','probe/primary-paired-module-records.json').find(r=>r.trace&&!r.primaryParentDirectionalBounds);
  const original=pair.file('paired','probe/primary-paired-module-'+record.sha256+'.wgsl').toString();
  const groups=[{entries:contracts.sceneLayout},{entries:contracts.layouts.primary},{entries:[]}];
  const programs=[false,!roundControl].map(cameraContinuation=>createReliefPrimaryTailModules(original,selector,groups,{cameraContinuation}).advance);
  assert.equal(programs[0].code,main.file('optimized','probe/tail-advance.wgsl').toString(),'Same actual RHI advance kernel');
  for(const [i,p]of programs.entries()){await save('program-'+i+'.wgsl',p.code);await save('program-'+i+'-layouts.json',p.bindGroups);}
  await save('source-provenance.json',host.provenance);
  for(const p of ['tools/relief-primary-camera-gpu.mjs','shaders/webgpu/relief-primary-tail.mjs','shaders/webgpu/relief-root-continuation.mjs','shaders/webgpu/wgsl-module-selector.js'])await save('source-'+p.replaceAll('/','__'),await readFile(p));
  for(const n of ['uniforms.bin','relief.bin','reference32768.bin'])await save(n,input(n));
  await save('initial.bin',initial);await save('indices.json',indices);
  const errors=[],cohorts=[],compiles=[],outputs=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter&&adapter.features.has('timestamp-query'));
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query']}),owned=[];let closing=false,scoped=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));device.lost.then(i=>{if(!closing||i.reason!=='destroyed')errors.push(i.message);});
    const own=o=>(owned.push(o),o),U=GPUBufferUsage;
    const buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.length,usage}));if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    try{
      device.pushErrorScope('validation');scoped=true;
      const queue=buffer(initial,U.STORAGE|U.COPY_SRC|U.COPY_DST),field=buffer(input('relief.bin'),U.STORAGE|U.COPY_DST);
      const uniform=buffer(input('uniforms.bin'),U.UNIFORM|U.COPY_DST),params=buffer(Buffer.from(new Uint32Array([7,0,512,320]).buffer),U.UNIFORM|U.COPY_DST);
      const indirect=buffer(Buffer.from(new Uint32Array([Math.ceil(indices.length/64),1,1,0]).buffer),U.INDIRECT|U.COPY_DST);
      const query=own(device.createQuerySet({type:'timestamp',count:2})),resolved=buffer(16,U.QUERY_RESOLVE|U.COPY_SRC),timeRead=buffer(16,U.COPY_DST|U.MAP_READ),stateRead=buffer(initial.length,U.COPY_DST|U.MAP_READ);
      const resources=new Map([['0:0',uniform],['0:18',field],['3:0',queue],['3:2',params]]),pipelines=[];
      for(const [variant,p]of programs.entries()){
        if(roundControl&&variant===1){assert.equal(p.code,programs[0].code);pipelines.push(pipelines[0]);continue;}
        const layouts=p.bindGroups.map(d=>device.createBindGroupLayout(d)),bindings=p.bindGroups.map((d,g)=>device.createBindGroup({layout:layouts[g],entries:d.entries.map(e=>{
          const b=resources.get(g+':'+e.binding);assert.ok(e.buffer&&b);return{binding:e.binding,resource:{buffer:b}};
        })}));
        const start=performance.now(),module=device.createShaderModule({code:p.code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:p.entryPoint}});
        compiles.push({variant,ms:performance.now()-start});pipelines.push({pipeline,bindings});
      }
      async function draw(variant,bytes=initial){
        device.queue.writeBuffer(queue,0,bytes);const e=device.createCommandEncoder(),pass=e.beginComputePass({timestampWrites:{querySet:query,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}});
        const p=pipelines[variant];pass.setPipeline(p.pipeline);p.bindings.forEach((g,i)=>pass.setBindGroup(i,g));
        for(let i=0;i<(roundControl&&variant===1?2:31);i++)pass.dispatchWorkgroupsIndirect(indirect,0);pass.end();
        e.resolveQuerySet(query,0,2,resolved,0);e.copyBufferToBuffer(resolved,0,timeRead,0,16);e.copyBufferToBuffer(queue,0,stateRead,0,initial.length);device.queue.submit([e.finish()]);
        await timeRead.mapAsync(GPUMapMode.READ);const raw=Buffer.from(timeRead.getMappedRange().slice(0));timeRead.unmap();
        const begin=raw.readBigUInt64LE(0),end=raw.readBigUInt64LE(8);assert.ok(end>=begin&&end>0n);
        await stateRead.mapAsync(GPUMapMode.READ);const state=Buffer.from(stateRead.getMappedRange().slice(0));stateRead.unmap();
        assert.ok(state.subarray(16+indices.length*112).equals(initial.subarray(16+indices.length*112)),'Untouched guard records');
        return{raw:[String(begin),String(end)],gpuMs:Number(end-begin)/1e6,state};
      }
      for(const [cohort,variant]of [0,1,1,0,0,1].entries()){
        const samples=[];let state;
        for(let i=0;i<40;i++){const r=await draw(variant);samples.push({raw:r.raw,gpuMs:r.gpuMs});state=r.state;}
        await save('cohort-'+cohort+'.bin',state);outputs.push(state);cohorts.push({cohort,variant,samples});
      }
      if(!roundControl){
        const bad=Buffer.from(initial);bad.writeFloatLE(bad.readFloatLE(32)+1,32);
        const rejected=await draw(1,bad);await save('wrong-origin.bin',rejected.state);assert.equal(rejected.state.readUInt32LE(12),1);
        assert.equal(rejected.state.readUInt32LE(112),3);assert.equal(rejected.state.readUInt32LE(8),0);
      }
      assert.equal(await device.popErrorScope(),null);scoped=false;await device.queue.onSubmittedWorkDone();assert.deepEqual(errors,[]);
    }finally{if(scoped){const e=await device.popErrorScope();if(e)errors.push(e.message);}for(const o of owned.reverse())o.destroy();closing=true;device.destroy();}
  });
  const exact=outputs.every(b=>b.equals(outputs[0]));
  for(const b of outputs){assert.equal(b.readUInt32LE(0),930);assert.equal(b.readUInt32LE(4),0);assert.equal(b.readUInt32LE(8),0);assert.equal(b.readUInt32LE(12),0);}
  const summary=[0,1].map(variant=>summarizeMs(cohorts.filter(c=>c.variant===variant).flatMap(c=>c.samples.slice(12).map(s=>s.gpuMs))));
  await save('report.json',{exact,roundControl,cohorts,compiles,summary,errors,scope:'Synthetic ordered queue reconstructed from actual saved strip seed states and actual RHI kernel; NOT full-RHI/browser performance.'});
  console.log(JSON.stringify({exact,compiles,summary}));if(!exact)process.exitCode=1;
}
const [dawn,destination,child]=process.argv.slice(2);
if(child==='child')await run(dawn,destination);
else{assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const result=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],{deadlineMs:90000,onOutput(n,b){logs[n].push(b);}});
  for(const [n,parts]of Object.entries(logs))await writeFile(join(out,n+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;}

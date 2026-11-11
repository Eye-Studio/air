import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadHeadlessRhiHost} from './helpers/headless-rhi-host.mjs';
import {assembleBodyQueryModule} from '../shaders/webgpu/body-query-stage.mjs';
import {createReliefRootContinuationWGSL,ROOT_CONTINUATION_ABI} from '../shaders/webgpu/relief-root-continuation.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const count=10240,guardCount=7,stateBytes=96;
const seeded=process.env.AIR_RELIEF_SEED==='1';
const retryControl=process.env.AIR_RELIEF_RETRY_CONTROL==='1';
assert.ok(!(seeded&&retryControl),'Retry control must start at canonical initialization');
async function run(dawn,destination){
  const out=resolve(destination);await mkdir(out);
  const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||Buffer.isBuffer(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  const fixture=resolve('.air-agents/rocket-primary-root-reference-20261111/probe'),pair=resolve('.air-agents/rocket-primary-parent-paired-20261111/probe');
  const files=Object.fromEntries(await Promise.all(['rays.bin','uniforms.bin','relief.bin','baseline.bin','candidate.bin','reference32768.bin']
    .map(async name=>[name,await readFile(join(fixture,name))])));
  const records=JSON.parse(await readFile(join(pair,'primary-paired-module-records.json'))).filter(r=>r.trace);
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const host=await loadHeadlessRhiHost({sourceRoot:resolve('.air-agents/rocket-primary-parent-candidate-20261111'),globals:api.globals,
    gpu:{requestAdapter:async()=>{throw Error('No RHI device acquisition');},getPreferredCanvasFormat:()=> 'rgba8unorm'}});
  const selector=host.window.EngineWgslModuleSelector,contracts=host.window.EngineWebGPUProPipelines.getProResourceContracts();
  const layouts=[{entries:contracts.sceneLayout},{entries:contracts.layouts.primary},{entries:[]}];
  const queryLayouts=[{binding:0,visibility:4,buffer:{type:'read-only-storage',minBindingSize:32}},
    {binding:1,visibility:4,buffer:{type:'storage',minBindingSize:96}},
    {binding:2,visibility:4,buffer:{type:'uniform',minBindingSize:16}}];
  const declarations=`
@group(3) @binding(0) var<storage,read> resumeRays:array<vec4f>;
@group(3) @binding(1) var<storage,read_write> resumeStates:array<ReliefRootState>;
@group(3) @binding(2) var<uniform> resumeParams:vec4u;
`;
  const entry=kind=>declarations+`
@compute @workgroup_size(64) fn resume${kind}Main(@builtin(global_invocation_id) gid:vec3u){
  let count=min(resumeParams.x,min(arrayLength(&resumeStates),arrayLength(&resumeRays)/2u));
  if(gid.x>=count){return;}
  ${kind==='Begin'?`let o=resumeRays[2u*gid.x];let d=resumeRays[2u*gid.x+1u];
  resumeStates[gid.x]=${seeded?'seedReliefRoot':'beginReliefRoot'}(o.xyz,d.xyz,o.w,d.w,resumeParams.z,resumeParams.w);`
    :'resumeStates[gid.x]=advanceReliefRoot(resumeStates[gid.x],resumeParams.y,resumeParams.z,resumeParams.w);'}
}`;
  const programs=[];
  for(const [i,record]of records.entries()){
    const original=await readFile(join(pair,'primary-paired-module-'+record.sha256+'.wgsl'),'utf8');assert.equal(sha(original),record.sha256);
    const source=createReliefRootContinuationWGSL(original,selector.functionRange);
    for(const kind of ['Begin','Advance'])programs.push({variant:i,kind,
      ...assembleBodyQueryModule(source,selector,layouts,entry(kind),'resume'+kind+'Main',queryLayouts)});
  }
  // The immutable ray count also bounds admission to the state array.
  for(const [name,bytes]of Object.entries(files))await save(name,bytes);
  await save('abi.json',ROOT_CONTINUATION_ABI);await save('source-provenance.json',host.provenance);
  for(const path of ['tools/relief-root-continuation-gpu.mjs','shaders/webgpu/relief-root-continuation.mjs'])
    await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  const errors=[],compiles=[],results=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[];let closing=false,scoped=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));device.lost.then(i=>{if(!closing||i.reason!=='destroyed')errors.push(i.message);});
    const own=o=>(owned.push(o),o),storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
    const buffer=(data,usage)=>{const b=own(device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage}));if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    try{
      device.pushErrorScope('validation');scoped=true;
      const ubo=buffer(files['uniforms.bin'],GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),field=buffer(files['relief.bin'],storage);
      const rays=buffer(files['rays.bin'],storage),poison=Buffer.alloc((count+guardCount)*stateBytes);for(let i=0;i<poison.length;i+=4)poison.writeUInt32LE(0x7fc0a111,i);
      const states=buffer(poison,storage),params=buffer(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
      const read=buffer(poison.length,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const resources=new Map([['0:0',ubo],['0:18',field],['3:0',rays],['3:1',states],['3:2',params]]),pipelines=[];
      for(const [i,p]of programs.entries()){
        await save('program-'+i+'.wgsl',p.code);await save('program-'+i+'-layouts.json',p.bindGroups);
        const bgl=p.bindGroups.map(d=>device.createBindGroupLayout(d));
        const groups=p.bindGroups.map((d,g)=>device.createBindGroup({layout:bgl[g],entries:d.entries.map(e=>{
          assert.ok(e.buffer&&resources.has(g+':'+e.binding),'Captured buffer dependency only');return{binding:e.binding,resource:{buffer:resources.get(g+':'+e.binding)}};
        })}));
        const start=performance.now(),module=device.createShaderModule({code:p.code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:bgl}),compute:{module,entryPoint:p.entryPoint}});
        compiles.push({variant:p.variant,kind:p.kind,ms:performance.now()-start});pipelines.push({pipeline,groups});
      }
      const dispatch=(index,budget,epoch=7,view=0)=>{
        device.queue.writeBuffer(params,0,new Uint32Array([count,budget,epoch,view]));
        const {pipeline,groups}=pipelines[index],encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);
        groups.forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(Math.ceil((count+guardCount)/64));pass.end();device.queue.submit([encoder.finish()]);
      };
      const snapshot=async name=>{
        const encoder=device.createCommandEncoder();encoder.copyBufferToBuffer(states,0,read,0,poison.length);device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();
        assert.ok(bytes.subarray(count*stateBytes).equals(poison.subarray(count*stateBytes)),'Guard records untouched');
        if(name!==null)await save(name+'.bin',bytes);return bytes;
      };
      const summarize=bytes=>{
        const status=[0,0,0,0];let retryPending=0,maxSteps=0;
        for(let i=0;i<count;i++){const o=i*stateBytes,s=bytes.readUInt32LE(o+80);assert.ok(s<4);status[s]++;
          maxSteps=Math.max(maxSteps,bytes.readUInt32LE(o+84));if(s===0&&bytes.readFloatLE(o+76)===1)retryPending++;
          assert.equal(bytes.readUInt32LE(o+88),7);assert.equal(bytes.readUInt32LE(o+92),0);
          for(let j=0;j<20;j++)assert.ok(Number.isFinite(bytes.readFloatLE(o+j*4)),'Initialized finite payload');
        }return{status,retryPending,maxSteps};
      };
      for(let variant=0;variant<2;variant++){
        device.queue.writeBuffer(states,0,poison);dispatch(variant*2,0);
        const initial=await snapshot('v'+variant+'-initial');dispatch(variant*2+1,0);assert.ok((await snapshot('v'+variant+'-zero')).equals(initial));
        if(!seeded)dispatch(variant*2+1,1024);const first=await snapshot('v'+variant+'-1024');
        const firstSummary=summarize(first);const scalar=files[variant?'candidate.bin':'baseline.bin'];
        let matched=0,firstRootBitDifferences=0,maxFirstRootDelta=0;
        for(let i=0;i<count;i++)if(scalar.readFloatLE(i*32)>=0){assert.equal(first.readUInt32LE(i*96+80),1);
          if(first.readUInt32LE(i*96+72)!==scalar.readUInt32LE(i*32)){firstRootBitDifferences++;maxFirstRootDelta=Math.max(maxFirstRootDelta,Math.abs(first.readFloatLE(i*96+72)-scalar.readFloatLE(i*32)));}matched++;}
        for(let round=1;round<32;round++)dispatch(variant*2+1,1024);
        const final=await snapshot('v'+variant+'-final'),finalSummary=summarize(final);
        assert.equal(finalSummary.status[0],0);assert.equal(finalSummary.status[3],0);
        const reference=files['reference32768.bin'];let misses=0,extra=0,referenceRootBitDifferences=0;
        for(let i=0;i<count;i++){const hit=final.readUInt32LE(i*96+80)===1,ref=reference.readFloatLE(i*32)>=0;misses+=ref&&!hit;extra+=hit&&!ref;
          if(ref&&final.readUInt32LE(i*96+72)!==reference.readUInt32LE(i*32))referenceRootBitDifferences++;}
        assert.equal(misses,0);assert.equal(extra,0);
        dispatch(variant*2+1,1024);assert.ok((await snapshot('v'+variant+'-terminal')).equals(final),'Completed state idempotence');
        let clampExpected=first;
        if(seeded){device.queue.writeBuffer(states,0,first);dispatch(variant*2+1,1024);clampExpected=await snapshot('v'+variant+'-two-chunks');}
        device.queue.writeBuffer(states,0,poison);dispatch(variant*2,0);dispatch(variant*2+1,0xffffffff);
        assert.ok((await snapshot('v'+variant+'-clamped')).equals(clampExpected),'Chunk cap remains1024');
        device.queue.writeBuffer(states,0,poison);dispatch(variant*2,0);
        for(let round=0;round<32;round++)for(const chunk of [1,7,31,985])dispatch(variant*2+1,chunk);
        const split=await snapshot('v'+variant+'-split-final'),splitStateIdentity=split.equals(final);
        dispatch(variant*2+1,1,8,0);const invalid=await snapshot('v'+variant+'-wrong-epoch');
        for(let i=0;i<count;i++)assert.equal(invalid.readUInt32LE(i*96+80),3);
        dispatch(variant*2+1,1,7,0);assert.ok((await snapshot('v'+variant+'-invalid-sticky')).equals(invalid));
        device.queue.writeBuffer(states,0,first);dispatch(variant*2+1,1,7,1);const wrongView=await snapshot('v'+variant+'-wrong-view');
        for(let i=0;i<count;i++)assert.equal(wrongView.readUInt32LE(i*96+80),3);
        let retryWitnesses=null,retryStep=null;
        if(retryControl){
          device.queue.writeBuffer(states,0,initial);
          let retry=initial,beforeRetry=initial;retryWitnesses=0;
          for(let step=1;step<=64;step++){
            beforeRetry=retry;dispatch(variant*2+1,1);retry=await snapshot(null);
            for(let i=0;i<count;i++)if(retry.readUInt32LE(i*96+80)===0&&retry.readFloatLE(i*96+76)===1)retryWitnesses++;
            if(retryWitnesses>0){retryStep=step;break;}
          }
          await save('v'+variant+'-retry-before.bin',beforeRetry);await save('v'+variant+'-retry-one.bin',retry);
          for(let i=0;i<count;i++){
            const at=i*96;if(retry.readUInt32LE(at+80)!==0||retry.readFloatLE(at+76)!==1)continue;
            assert.equal(retry.readUInt32LE(at+84),retryStep);
            assert.ok(retry.subarray(at+48,at+72).equals(beforeRetry.subarray(at+48,at+72)),'Rejected enlarged step preserves trace and cursor');
          }
          assert.ok(retryWitnesses>0,'A real conservative-retry boundary witness is required');
          dispatch(variant*2+1,1);const afterRetry=await snapshot('v'+variant+'-retry-two');
          for(let i=0;i<count;i++){
            const at=i*96;if(retry.readUInt32LE(at+80)!==0||retry.readFloatLE(at+76)!==1)continue;
            assert.equal(afterRetry.readFloatLE(at+76),0,'Conservative step clears retry');assert.equal(afterRetry.readUInt32LE(at+84),retryStep+1);
          }
          device.queue.writeBuffer(states,0,retry);dispatch(variant*2+1,0,0,0);const noEpoch=await snapshot('v'+variant+'-zero-epoch');
          device.queue.writeBuffer(states,0,retry);dispatch(variant*2+1,0,8,0);const pendingMismatch=await snapshot('v'+variant+'-pending-epoch');
          for(let i=0;i<count;i++){assert.equal(noEpoch.readUInt32LE(i*96+80),3);assert.equal(pendingMismatch.readUInt32LE(i*96+80),3);}
        }
        results.push({variant,matchedScalarFirstChunk:matched,first:firstSummary,final:finalSummary,misses,extra,
          firstRootBitDifferences,maxFirstRootDelta,referenceRootBitDifferences,splitStateIdentity,retryWitnesses,retryStep});
      }
      assert.equal(await device.popErrorScope(),null);scoped=false;await device.queue.onSubmittedWorkDone();assert.deepEqual(errors,[]);
    }finally{if(scoped){const e=await device.popErrorScope();if(e)errors.push(e.message);}for(const o of owned.reverse())o.destroy();closing=true;device.destroy();}
  });
  const passed=results.every(r=>r.firstRootBitDifferences===0&&r.referenceRootBitDifferences===0&&r.splitStateIdentity);
  await save('report.json',{passed,seeded,retryControl,count,guardCount,abi:ROOT_CONTINUATION_ABI,compiles,results,errors,
    scope:'Actual recorded field/ray strip, bounded serialized WGSL root execution. Not production queue integration, full-frame image/performance, native or all-terrain acceptance.'});
  console.log(JSON.stringify({passed,results,errors}));if(!passed)process.exitCode=1;
}
const [dawn,destination,child]=process.argv.slice(2);
if(child==='child')await run(dawn,destination);
else{
  assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const result=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
    {deadlineMs:180000,onOutput(name,data){logs[name].push(data);}});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
}

import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadHeadlessRhiHost} from './helpers/headless-rhi-host.mjs';
import {assembleBodyQueryModule} from '../shaders/webgpu/body-query-stage.mjs';
import {createReliefRootContinuationWGSL} from '../shaders/webgpu/relief-root-continuation.mjs';
import {loadAuthenticatedCapture} from '../tests/helpers/authenticated-capture.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex'),count=10240;
async function run(dawn,destination){
  const out=resolve(destination);await mkdir(out);
  const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const origin=loadAuthenticatedCapture('docs/evidence/relief-root-continuation-20261111');
  const f=n=>origin.file('complete','probe/'+n);
  const pair=loadAuthenticatedCapture('docs/evidence/rocket-primary-parent-paired-20261111');
  const records=pair.json('paired','probe/primary-paired-module-records.json').filter(r=>r.trace);
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const host=await loadHeadlessRhiHost({sourceRoot:resolve('.air-agents/rocket-primary-parent-candidate-20261111'),globals:api.globals,
    gpu:{requestAdapter:async()=>{throw Error('No RHI acquisition');},getPreferredCanvasFormat:()=> 'rgba8unorm'}});
  const contracts=host.window.EngineWebGPUProPipelines.getProResourceContracts(),selector=host.window.EngineWgslModuleSelector;
  await save('source-provenance.json',host.provenance);
  for(const p of ['tools/relief-root-context-gpu.mjs','shaders/webgpu/relief-root-continuation.mjs'])await save('source-'+p.replaceAll('/','__'),await readFile(new URL('../'+p,import.meta.url)));
  for(const n of ['uniforms.bin','relief.bin','rays.bin','baseline.bin','candidate.bin','v0-1024.bin','v1-1024.bin'])await save(n,f(n));
  const programs=[];
  for(const [variant,r]of records.entries()){
    const original=pair.file('paired','probe/primary-paired-module-'+r.sha256+'.wgsl').toString();assert.equal(sha(original),r.sha256);
    const source=createReliefRootContinuationWGSL(original,selector.functionRange);
    for(const kind of ['scalar','inline','seed']){
      const calculation=kind==='scalar'?'let t=intersectGlobalReliefDistance(o.xyz,d.xyz,o.w,d.w);contextResults[gid.x]=vec4f(t,0.0,0.0,0.0);':
        (kind==='inline'?'let s=advanceReliefRoot(beginReliefRoot(o.xyz,d.xyz,o.w,d.w,7u,0u),1024u,7u,0u);':
          'let s=seedReliefRoot(o.xyz,d.xyz,o.w,d.w,7u,0u);')+'contextResults[gid.x]=vec4f(s.cursor.z,f32(s.control.x),f32(s.control.y),0.0);';
      const entry=`
@group(3) @binding(0) var<storage,read> contextRays:array<vec4f>;
@group(3) @binding(1) var<storage,read_write> contextResults:array<vec4f>;
@compute @workgroup_size(64) fn contextMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=min(arrayLength(&contextResults),arrayLength(&contextRays)/2u)){return;}
  let o=contextRays[2u*gid.x];let d=contextRays[2u*gid.x+1u];
  ${calculation}
}`;
      programs.push({variant,kind,...assembleBodyQueryModule(source,selector,[{entries:contracts.sceneLayout},{entries:contracts.layouts.primary},{entries:[]}],entry,'contextMain',[
        {binding:0,visibility:4,buffer:{type:'read-only-storage',minBindingSize:32}},
        {binding:1,visibility:4,buffer:{type:'storage',minBindingSize:16}}])});
    }
  }
  const errors=[],results=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[];let closing=false,scoped=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));device.lost.then(i=>{if(!closing||i.reason!=='destroyed')errors.push(i.message);});
    const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
    const buffer=(data,usage)=>{const b=device.createBuffer({size:typeof data==='number'?data:data.length,usage});owned.push(b);if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    try{
      device.pushErrorScope('validation');scoped=true;
      const uniforms=buffer(f('uniforms.bin'),GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),field=buffer(f('relief.bin'),storage),rays=buffer(f('rays.bin'),storage);
      const output=buffer(count*16,storage),read=buffer(count*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const resources=new Map([['0:0',uniforms],['0:18',field],['3:0',rays],['3:1',output]]);
      for(const [index,p]of programs.entries()){
        await save('program-'+index+'.wgsl',p.code);await save('program-'+index+'-layouts.json',p.bindGroups);
        const layouts=p.bindGroups.map(d=>device.createBindGroupLayout(d));
        const groups=p.bindGroups.map((d,g)=>device.createBindGroup({layout:layouts[g],entries:d.entries.map(e=>({binding:e.binding,resource:{buffer:resources.get(g+':'+e.binding)}}))}));
        const module=device.createShaderModule({code:p.code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:p.entryPoint}});
        device.queue.writeBuffer(output,0,new Float32Array(count*4).fill(NaN));
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);groups.forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(Math.ceil(count/64));pass.end();
        encoder.copyBufferToBuffer(output,0,read,0,count*16);device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
        const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();await save('output-'+index+'.bin',bytes);
        const old=f(p.variant?'candidate.bin':'baseline.bin'),split=f('v'+p.variant+'-1024.bin');
        let hits=0,oldBitDiff=0,splitBitDiff=0,oldMembershipDiff=0,splitMembershipDiff=0,maxOldDelta=0;
        for(let i=0;i<count;i++){
          const t=bytes.readFloatLE(i*16),ot=old.readFloatLE(i*32),st=split.readFloatLE(i*96+72);assert.ok(Number.isFinite(t));
          const hit=p.kind!=='scalar'?bytes.readFloatLE(i*16+4)===1:t>=0;hits+=hit;
          oldMembershipDiff+=hit!==(ot>=0);splitMembershipDiff+=hit!==(split.readUInt32LE(i*96+80)===1);
          if(hit&&ot>=0&&bytes.readUInt32LE(i*16)!==old.readUInt32LE(i*32)){oldBitDiff++;maxOldDelta=Math.max(maxOldDelta,Math.abs(t-ot));}
          if(hit&&st>=0&&bytes.readUInt32LE(i*16)!==split.readUInt32LE(i*96+72))splitBitDiff++;
        }
        results.push({variant:p.variant,kind:p.kind,hits,oldBitDiff,splitBitDiff,oldMembershipDiff,splitMembershipDiff,maxOldDelta});
      }
      assert.equal(await device.popErrorScope(),null);scoped=false;await device.queue.onSubmittedWorkDone();assert.deepEqual(errors,[]);
    }finally{if(scoped){const e=await device.popErrorScope();if(e)errors.push(e.message);}for(const b of owned.reverse())b.destroy();closing=true;device.destroy();}
  });
  await save('report.json',{executed:true,results,errors,scope:'Numerical context attribution only, not earliest-root/render/performance acceptance.'});console.log(JSON.stringify(results));
}
const [dawn,destination,child]=process.argv.slice(2);
if(child==='child')await run(dawn,destination);
else{
  assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const result=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],{deadlineMs:180000,onOutput(n,b){logs[n].push(b);}});
  for(const [n,parts]of Object.entries(logs))await writeFile(join(out,n+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
}

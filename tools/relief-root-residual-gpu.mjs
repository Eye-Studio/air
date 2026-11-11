import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {loadHeadlessRhiHost} from './helpers/headless-rhi-host.mjs';
import {assembleBodyQueryModule} from '../shaders/webgpu/body-query-stage.mjs';
import {createReliefRootContinuationWGSL} from '../shaders/webgpu/relief-root-continuation.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {createHash} from 'node:crypto';
import {loadAuthenticatedCapture} from '../tests/helpers/authenticated-capture.mjs';
import {evaluateReliefResiduals} from './relief-root-residual-evidence.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
const count=10240;
async function run(dawn,destination){
  const out=resolve(destination);await mkdir(out);
  const input=loadAuthenticatedCapture('docs/evidence/relief-root-continuation-20261111');
  const inputFile=name=>input.file('complete','probe/'+name);
  assert.equal(input.json('complete','probe/report.json').count,count);
  const generator=await readFile(new URL('../shaders/webgpu/relief-root-continuation.mjs',import.meta.url));
  assert.ok(generator.equals(inputFile('source-shaders__webgpu__relief-root-continuation.mjs')),'Originating generator must match');
  const save=(name,value)=>writeFile(join(out,name),Buffer.isBuffer(value)||typeof value==='string'?value:JSON.stringify(value,null,2),{flag:'wx'});
  const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
  const host=await loadHeadlessRhiHost({sourceRoot:resolve('.air-agents/rocket-primary-parent-candidate-20261111'),globals:api.globals,
    gpu:{requestAdapter:async()=>{throw Error('No RHI acquisition');},getPreferredCanvasFormat:()=> 'rgba8unorm'}});
  const contracts=host.window.EngineWebGPUProPipelines.getProResourceContracts();
  const records=JSON.parse(await readFile('.air-agents/rocket-primary-parent-paired-20261111/probe/primary-paired-module-records.json')).filter(r=>r.trace);
  const uniforms=inputFile('uniforms.bin'),relief=inputFile('relief.bin');
  await save('input-identity.json',{archive:'docs/evidence/relief-root-continuation-20261111',run:'complete',generator:sha(generator),uniforms:sha(uniforms),relief:sha(relief),
    states:[0,1].map(v=>sha(inputFile('v'+v+'-final.bin')))});
  await save('uniforms.bin',uniforms);await save('relief.bin',relief);
  for(const path of ['tools/relief-root-residual-gpu.mjs','shaders/webgpu/relief-root-continuation.mjs'])await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
  await save('source-provenance.json',host.provenance);
  const errors=[],results=[];
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[];let closing=false,scoped=false;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));device.lost.then(i=>{if(!closing||i.reason!=='destroyed')errors.push(i.message);});
    const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
    const buffer=(data,usage)=>{const b=device.createBuffer({size:typeof data==='number'?data:data.byteLength,usage});owned.push(b);if(typeof data!=='number')device.queue.writeBuffer(b,0,data);return b;};
    try{
      device.pushErrorScope('validation');scoped=true;
      const ubo=buffer(uniforms,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),field=buffer(relief,storage);
      const stateBuffer=buffer(count*96,storage),output=buffer(count*16,storage),read=buffer(count*16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      for(const [variant,record]of records.entries()){
        const states=inputFile('v'+variant+'-final.bin').subarray(0,count*96);await save('v'+variant+'-states.bin',states);
        for(let i=0;i<count;i++)assert.ok([1,2].includes(states.readUInt32LE(i*96+80)),'Only completed records are checked');
        const original=await readFile('.air-agents/rocket-primary-parent-paired-20261111/probe/primary-paired-module-'+record.sha256+'.wgsl','utf8');
        assert.equal(sha(original),record.sha256,'Original module identity');
        const source=createReliefRootContinuationWGSL(original,host.window.EngineWgslModuleSelector.functionRange);
        const entry=`
@group(3) @binding(0) var<storage,read> residualStates:array<ReliefRootState>;
@group(3) @binding(1) var<storage,read_write> residualValues:array<vec4f>;
@compute @workgroup_size(64) fn residualMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=min(arrayLength(&residualStates),arrayLength(&residualValues))){return;}
  let state=residualStates[gid.x];let t=state.cursor.z;
  var result=vec4f(-1.0,0.0,0.0,0.0);
  if(state.control.x==1u){
    let position=state.rayOrigin.xyz+state.rayDirection.xyz*t;
    result=vec4f(t,globalReliefField(position),
      globalReliefTraceSample(position,state.rayDirection.xyz,state.interval.w).x,max(0.05,abs(t)*1e-6));
  }
  residualValues[gid.x]=result;
}`;
        const program=assembleBodyQueryModule(source,host.window.EngineWgslModuleSelector,[{entries:contracts.sceneLayout},{entries:contracts.layouts.primary},{entries:[]}],entry,'residualMain',[
          {binding:0,visibility:4,buffer:{type:'read-only-storage',minBindingSize:96}},
          {binding:1,visibility:4,buffer:{type:'storage',minBindingSize:16}}]);
        await save('program-'+variant+'.wgsl',program.code);await save('program-'+variant+'-layouts.json',program.bindGroups);
        const resources=new Map([['0:0',ubo],['0:18',field],['3:0',stateBuffer],['3:1',output]]);
        const layouts=program.bindGroups.map(d=>device.createBindGroupLayout(d));
        const groups=program.bindGroups.map((d,g)=>device.createBindGroup({layout:layouts[g],entries:d.entries.map(e=>({binding:e.binding,resource:{buffer:resources.get(g+':'+e.binding)}}))}));
        const module=device.createShaderModule({code:program.code});assert.deepEqual((await module.getCompilationInfo()).messages.filter(m=>m.type==='error'),[]);
        const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:program.entryPoint}});
        device.queue.writeBuffer(stateBuffer,0,states);device.queue.writeBuffer(output,0,new Float32Array(count*4).fill(NaN));
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);groups.forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(Math.ceil(count/64));pass.end();
        encoder.copyBufferToBuffer(output,0,read,0,count*16);device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
        const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();await save('v'+variant+'-residuals.bin',bytes);
        results.push({variant,...evaluateReliefResiduals(states,bytes,count)});
      }
      assert.equal(await device.popErrorScope(),null);scoped=false;await device.queue.onSubmittedWorkDone();assert.deepEqual(errors,[]);
    }finally{if(scoped){const e=await device.popErrorScope();if(e)errors.push(e.message);}for(const o of owned.reverse())o.destroy();closing=true;device.destroy();}
  });
  const passed=results.every(r=>r.fullFieldFailures===0&&r.traceFieldFailures===0);
  await save('report.json',{passed,count,results,errors,scope:'Independent GPU evaluation of final state positions using actual full/trace scalar fields. Not exact first-root proof, rendering/performance or host queue integration.'});
  console.log(JSON.stringify({passed,results}));if(!passed)process.exitCode=1;
}
const [dawn,destination,child]=process.argv.slice(2);
if(child==='child')await run(dawn,destination);
else{
  assert.ok(dawn&&destination);const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
  const result=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],{deadlineMs:180000,onOutput(name,data){logs[name].push(data);}});
  for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
  await writeFile(join(out,'owner.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));if(!result.passed)process.exitCode=1;
}

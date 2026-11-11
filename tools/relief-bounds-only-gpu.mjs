import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {reliefFieldGpuFixture,reliefFieldGpuShader} from './relief-field-gpu-probe.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
async function run(dawn,reference,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'}),sha=b=>createHash('sha256').update(b).digest('hex');
  const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
  const field=parent('global-relief.bin'),uniform=parent('query-uniforms-sun-0-horizon.bin'),rows=JSON.parse(await readFile(join(reference,'probe/contexts.json'))),fixture=reliefFieldGpuFixture(field,rows);
  const canonical=parent('budget-candidate-atmosphere.wgsl').toString(),selector=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),code=reliefFieldGpuShader(canonical,selector,{boundsOnly:true});
  const original=await readFile(join(reference,'probe/actual.bin'));assert.equal(original.length,rows.length*240);
  const report={passed:false,errors:[],resourcesDestroyed:0,referenceSha256:sha(original),scope:'Changed QA shader omits scalar reference evaluations; exact bounds and single pipeline preparation wall only, NOT frame time/startup/cache-independent comparison or production acceptance'};
  await save('shader.wgsl',code);await save('input.bin',fixture.input);await save('driver.mjs',await readFile(fileURLToPath(import.meta.url)));
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};const device=await adapter.requestDevice(),owned=[],own=r=>(owned.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      const start=performance.now(),module=device.createShaderModule({code}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save('diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaReliefFieldMain'}});report.prepareMs=performance.now()-start;
      const upload=(b,usage=GPUBufferUsage.STORAGE)=>{const r=own(device.createBuffer({size:b.length,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(r,0,b);return r;};
      const ub=upload(uniform,GPUBufferUsage.UNIFORM),fb=upload(field),hb=upload(fixture.packet),ib=upload(fixture.input),size=rows.length*80;
      const ob=own(device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(ob,0,new Uint32Array(size/4).fill(0x7fc00000));const rb=own(device.createBuffer({size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const group=(i,a)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(i),entries:a.map(([binding,buffer])=>({binding,resource:{buffer}}))});
      const g0=group(0,[[0,ub],[18,fb]]),g1=group(1,[[0,hb],[1,ib],[2,ob]]),e=device.createCommandEncoder(),pass=e.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,g0);pass.setBindGroup(1,g1);pass.dispatchWorkgroups(Math.ceil(rows.length/64));pass.end();e.copyBufferToBuffer(ob,0,rb,0,size);device.queue.submit([e.finish()]);
      await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save('actual.bin',actual);
      for(let i=0;i<rows.length;i++)assert.ok(actual.subarray(i*80,(i+1)*80).equals(original.subarray(i*240,i*240+80)),`Bounds changed at${i}`);
      report.exactContexts=rows.length;const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope)report.validationError=(await device.popErrorScope())?.message??null;for(const r of owned.reverse())r.destroy();report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const[dawn,reference,out,child]=process.argv.slice(2);assert.ok(dawn&&reference&&out);
if(child==='child')await run(resolve(dawn),resolve(reference),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(reference),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}

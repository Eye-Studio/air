import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {pointGridGpuFixture,pointGridGpuShader,checkPointGridGpu} from './point-grid-gpu-probe.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
async function run(dawn,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'}),sha=b=>createHash('sha256').update(b).digest('hex');
  const e=loadRocketEvidence(new URL('../docs/evidence/point-grid-values-20261111/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const old=n=>e.blob(e.archive.cases.values.files['probe/'+n]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
  const field=parent('global-relief.bin'),original=old('contexts.json'),canonical=parent('budget-candidate-atmosphere.wgsl').toString(),fixture=pointGridGpuFixture(field,JSON.parse(original));
  const selector=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),code=pointGridGpuShader(canonical,selector,fixture.rows.length);
  const report={passed:false,errors:[],resourcesDestroyed:0,fieldSha256:sha(field),originalContextsSha256:sha(original),packetSha256:sha(fixture.packet),canonicalSha256:sha(canonical),scope:'GPU coordinate plus point bilinear height/weight bounds and sampled scalar agreement; not composed terrain/radial/continuous traversal, RHI, image or FPS acceptance'};
  for(const[n,v]of Object.entries({'shader.wgsl':code,'contexts.json':fixture.rows,'input.bin':fixture.input}))await save(n,v);
  const sources={};for(const path of ['shaders/webgpu/point-grid-bounds.mjs','tools/point-grid-gpu-probe.mjs','tools/point-grid-gpu.mjs'])sources[path]=(await readFile(new URL('../'+path,import.meta.url))).toString();await save('sources.json',sources);
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice(),owned=[],own=r=>(owned.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      const start=performance.now(),module=device.createShaderModule({code}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save('diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});report.prepareMs=performance.now()-start;
      const upload=b=>{const r=own(device.createBuffer({size:b.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(r,0,b);return r;};
      const packet=upload(fixture.packet),input=upload(fixture.input),fb=upload(field),size=fixture.rows.length*112;
      const output=own(device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(output,0,new Uint32Array(size/4).fill(0x7fc00000));
      const rb=own(device.createBuffer({size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[[0,packet],[1,input],[2,output],[18,fb]].map(([binding,buffer])=>({binding,resource:{buffer}}))});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(fixture.rows.length/64));pass.end();encoder.copyBufferToBuffer(output,0,rb,0,size);device.queue.submit([encoder.finish()]);
      await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save('actual.bin',actual);report.result=checkPointGridGpu(fixture,actual,old('actual.bin'));
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope)report.validationError=(await device.popErrorScope())?.message??null;for(const r of owned.reverse())r.destroy();report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const[dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
if(child==='child')await run(resolve(dawn),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}

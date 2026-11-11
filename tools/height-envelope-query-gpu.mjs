import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {heightEnvelopeQueryWgsl} from '../shaders/webgpu/height-envelope-query.mjs';
import {heightEnvelopeQueryFixture,checkHeightEnvelopeQuery} from './height-envelope-query-fixture.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

export function heightEnvelopeProbe(count){return heightEnvelopeQueryWgsl+`
struct Case { rect:vec4i,params:vec4u, }
@group(0) @binding(1) var<storage,read> cases:array<Case>;
@group(0) @binding(2) var<storage,read_write> outputs:array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${count}u){return;}let c=cases[gid.x];outputs[gid.x]=heightEnvelopeRect(c.params.x,c.rect,c.params.y);
}`;}
async function run(dawn,capture,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const field=await readFile(join(capture,'probe/global-relief.bin')),fixture=heightEnvelopeQueryFixture(field),code=heightEnvelopeProbe(fixture.cases.length);
  const sha=b=>createHash('sha256').update(b).digest('hex');
  const report={passed:false,errors:[],resourcesDestroyed:0,fieldSha256:sha(field),packetSha256:sha(fixture.packet),
    scope:'GPU rectangle extrema queries only; no coordinate/interpolation/field bounds, ray traversal, RHI integration or FPS acceptance'};
  for(const[n,v]of Object.entries({'shader.wgsl':code,'input.bin':fixture.input,'cases.json':fixture.cases}))await save(n,v);
  const sources={};for(const p of ['engine/world/height-envelope-gpu-packet.mjs','shaders/webgpu/height-envelope-query.mjs','tools/height-envelope-query-fixture.mjs','tools/height-envelope-query-gpu.mjs'])sources[p]=(await readFile(new URL('../'+p,import.meta.url))).toString();await save('sources.json',sources);
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    const device=await adapter.requestDevice(),owned=[],own=r=>(owned.push(r),r);let closing=false,scope=true;
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      const start=performance.now(),module=device.createShaderModule({code}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save('diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}});report.prepareMs=performance.now()-start;
      const upload=b=>{const r=own(device.createBuffer({size:b.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(r,0,b);return r;};
      const packet=upload(fixture.packet),input=upload(fixture.input),size=fixture.cases.length*16;
      const output=own(device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(output,0,new Uint32Array(size/4).fill(0x7fc00000));
      const rb=own(device.createBuffer({size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[packet,input,output].map((buffer,binding)=>({binding,resource:{buffer}}))});
      const e=device.createCommandEncoder(),p=e.beginComputePass();p.setPipeline(pipeline);p.setBindGroup(0,group);p.dispatchWorkgroups(Math.ceil(fixture.cases.length/64));p.end();e.copyBufferToBuffer(output,0,rb,0,size);device.queue.submit([e.finish()]);
      await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save('actual.bin',actual);report.result=checkHeightEnvelopeQuery(fixture,actual);
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope)report.validationError=(await device.popErrorScope())?.message??null;for(const r of owned.reverse())r.destroy();report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const[dawn,capture,out,child]=process.argv.slice(2);assert.ok(dawn&&capture&&out);
  if(child==='child')await run(resolve(dawn),resolve(capture),resolve(out));
  else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(capture),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
    for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}
}

import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {composedReliefFixture,composedReliefShader,checkComposedRelief} from './composed-relief-probe.mjs';

async function run(dawn,capture,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const read=n=>readFile(join(capture,'probe',n)),uniforms=await read('query-uniforms-sun-0-horizon.bin'),records=await read('query-samples-sun-0-horizon.bin'),field=await read('global-relief.bin');
  const canonical=(await read('budget-candidate-atmosphere.wgsl')).toString(),selector=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const fixture=composedReliefFixture(uniforms,records,field),code=composedReliefShader(canonical,selector,fixture.cases.length);
  await save('contexts.json',fixture.contexts);await save('cases.json',fixture.cases);await save('input.bin',fixture.input);await save('shader.wgsl',code);await save('uniforms.bin',uniforms);
  for(const name of ['composed-relief-envelope.mjs','planet-height-envelope.mjs','parent-grid-height-envelope.mjs','parent-ray-coordinate-envelope.mjs',
    'point-grid-value-envelope.mjs','point-ray-coordinate-envelope.mjs','point-actor-mask-envelope.mjs','radial-altitude-envelope.mjs','height-f32-envelope.mjs','height-envelope.mjs','f32-coordinate-interval.mjs'])
    await save(name,await readFile(new URL('../engine/world/'+name,import.meta.url)));
  for(const name of ['composed-relief-probe.mjs','composed-relief-gpu.mjs'])await save(name,await readFile(new URL(name,import.meta.url)));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  const report={passed:false,errors:[],uniformsSha256:sha(uniforms),recordsSha256:sha(records),fieldSha256:sha(field),resourcesDestroyed:0,
    fieldBinding:{packetBytes:field.length,bindingBytes:20635844,provenance:'Selected-source inferred capacity, not GPU readback'},
    scope:'Sampled full composed-relief field enclosure only; no GPU traversal, continuous compiler proof, completed visibility, FPS or production acceptance'};
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice(),resources=[],own=r=>(resources.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      const module=device.createShaderModule({code}),diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save('diagnostics.json',diagnostics);assert.ok(!diagnostics.some(m=>m.type==='error'));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaComposedMain'}});
      const upload=(bytes,usage)=>{const b=own(device.createBuffer({size:bytes.length,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,bytes);return b;};
      const ub=upload(uniforms,GPUBufferUsage.UNIFORM),ib=upload(fixture.input,GPUBufferUsage.STORAGE);
      const fb=own(device.createBuffer({size:20635844,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));assert.ok(field.length<=20635844);device.queue.writeBuffer(fb,0,field);
      const bytes=fixture.cases.length*32,output=own(device.createBuffer({size:bytes,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(output,0,new Uint32Array(bytes/4).fill(0x7fc00000));
      const rb=own(device.createBuffer({size:bytes,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const g0=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:ub}},{binding:18,resource:{buffer:fb}}]});
      const g1=device.createBindGroup({layout:pipeline.getBindGroupLayout(1),entries:[{binding:0,resource:{buffer:ib}},{binding:1,resource:{buffer:output}}]});
      const e=device.createCommandEncoder(),p=e.beginComputePass();p.setPipeline(pipeline);p.setBindGroup(0,g0);p.setBindGroup(1,g1);p.dispatchWorkgroups(Math.ceil(fixture.cases.length/64));p.end();e.copyBufferToBuffer(output,0,rb,0,bytes);device.queue.submit([e.finish()]);
      await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save('actual.bin',actual);report.result=checkComposedRelief(fixture,actual);
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope){scope=false;report.validationError=(await device.popErrorScope())?.message??null;}for(const r of resources.reverse())r.destroy();report.resourcesDestroyed=resources.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const[dawn,capture,out,child]=process.argv.slice(2);assert.ok(dawn&&capture&&out);
if(child==='child')await run(resolve(dawn),resolve(capture),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(capture),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}

import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {parentCoordinateFixture,parentCoordinateShader,checkParentCoordinate} from './parent-coordinate-probe.mjs';

async function run(dawn,capture,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const read=n=>readFile(join(capture,'probe',n)),uniforms=await read('query-uniforms-sun-0-horizon.bin'),records=await read('query-samples-sun-0-horizon.bin'),field=await read('global-relief.bin');
  const canonical=(await read('budget-candidate-atmosphere.wgsl')).toString(),selector=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const fixture=parentCoordinateFixture(uniforms,records,field),code=parentCoordinateShader(canonical,selector);
  await save('contexts.json',fixture.contexts);await save('cases.json',fixture.cases);await save('input.bin',fixture.input);await save('shader.wgsl',code);await save('header.bin',fixture.header);
  for(const[name,u]of Object.entries(fixture.cohorts))await save('uniforms-'+name+'.bin',u);
  for(const name of ['parent-ray-coordinate-envelope.mjs','f32-coordinate-interval.mjs','height-envelope.mjs'])await save(name,await readFile(new URL('../engine/world/'+name,import.meta.url)));
  for(const name of ['parent-coordinate-probe.mjs','parent-coordinate-gpu.mjs'])await save(name,await readFile(new URL(name,import.meta.url)));
  const sha=b=>createHash('sha256').update(b).digest('hex');
  const report={passed:false,errors:[],uniformsSha256:sha(uniforms),recordsSha256:sha(records),fieldSha256:sha(field),resourcesDestroyed:0,
    scope:'Sampled supported parent coordinate arithmetic only; no polar/quadrant coverage, parent heights, ray traversal, FPS or production acceptance'};
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice(),resources=[],own=r=>(resources.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      const module=device.createShaderModule({code}),diagnostics=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save('diagnostics.json',diagnostics);assert.ok(!diagnostics.some(m=>m.type==='error'));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'main'}}),actual=Buffer.alloc(fixture.cases.length*16);let offset=0;
      const hb=own(device.createBuffer({size:fixture.header.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(hb,0,fixture.header);
      for(const[cohort,uniform]of Object.entries(fixture.cohorts)){
        const count=fixture.cases.filter(v=>fixture.contexts[v.context].cohort===cohort).length,input=fixture.input.subarray(offset*48,(offset+count)*48);
        const ub=own(device.createBuffer({size:uniform.length,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(ub,0,uniform);
        const ib=own(device.createBuffer({size:input.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(ib,0,input);
        const output=own(device.createBuffer({size:count*16,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(output,0,new Uint32Array(count*4).fill(0x7fc00000));
        const rb=own(device.createBuffer({size:count*16,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
        const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:ub}},{binding:1,resource:{buffer:ib}},{binding:2,resource:{buffer:output}},{binding:18,resource:{buffer:hb}}]});
        const e=device.createCommandEncoder(),p=e.beginComputePass();p.setPipeline(pipeline);p.setBindGroup(0,group);p.dispatchWorkgroups(Math.ceil(count/64));p.end();e.copyBufferToBuffer(output,0,rb,0,count*16);device.queue.submit([e.finish()]);
        await rb.mapAsync(GPUMapMode.READ);Buffer.from(rb.getMappedRange()).copy(actual,offset*16);rb.unmap();offset+=count;
      }
      assert.equal(offset,fixture.cases.length);await save('actual.bin',actual);report.result=checkParentCoordinate(fixture,actual);
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope){scope=false;report.validationError=(await device.popErrorScope())?.message??null;}for(const r of resources.reverse())r.destroy();report.resourcesDestroyed=resources.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const[dawn,capture,out,child]=process.argv.slice(2);assert.ok(dawn&&capture&&out);
if(child==='child')await run(resolve(dawn),resolve(capture),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(capture),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}

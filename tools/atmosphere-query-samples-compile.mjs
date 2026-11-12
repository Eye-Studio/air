import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {buildAtmosphereQuerySamples} from './helpers/atmosphere-query-samples.mjs';
import {buildAtmosphereRequestGather} from './helpers/atmosphere-request-gather.mjs';
import {buildAtmosphereScalarQueryStage} from './helpers/atmosphere-scalar-query-stage.mjs';

async function run(dawn,input,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const window={};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const gather=process.env.AIR_ATMOSPHERE_REQUEST_GATHER==='1';
  const scalar=process.env.AIR_ATMOSPHERE_SCALAR_QUERIES==='1';assert.ok(!scalar||gather);
  const source=await readFile(input,'utf8'),built=(scalar?buildAtmosphereScalarQueryStage:gather?buildAtmosphereRequestGather:buildAtmosphereQuerySamples)(source,{selector:window.EngineWgslModuleSelector});await save('samples.wgsl',built.source);
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    assert.ok(adapter.limits.maxStorageTexturesPerShaderStage>=8);
    const device=await adapter.requestDevice({requiredLimits:{maxStorageTexturesPerShaderStage:8}}),report={passed:false,errors:[],mode:gather?'bounded-request-gather':'sample-records',adapter:{vendor:adapter.info.vendor,architecture:adapter.info.architecture,device:adapter.info.device,description:adapter.info.description},scope:'Actual atmosphere pipeline compilation; gather mode also runs synthetic overflow control. No scene dispatch/image/performance acceptance'};
    if(scalar){report.mode='exact-scalar-query-stage';report.scope='Canonical intersection query pipeline compilation only. No dispatch, result equivalence, visibility proof, image or performance acceptance';}
    let closing=false;const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
    device.pushErrorScope('validation');let scope=true;
    try{
      const module=device.createShaderModule({code:built.source}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
      await save('diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
      const begin=performance.now();await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:built.entryPoint??'atmosphereMain'}});report.pipelineWallMs=performance.now()-begin;
      report.entryPoint=built.entryPoint??'atmosphereMain';
      if(gather&&!scalar){
        // Exercise the exact gather declarations on GPU, independently of the expensive scene.
        const declarations=built.source.slice(built.source.indexOf('struct QaRequestGatherRecord'))
          .replace('/* QA_REQUEST_GATHER_END */','');
        const code=declarations+`
@compute @workgroup_size(64) fn gatherControl(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= 257u) { return; }
  qaRequestGatherPixel = vec2u(id.x, 7u);
  qaRequestGatherPublish(vec3f(f32(id.x), 2.0, 3.0), vec3f(0.0, 1.0, 0.0), id.x % 12u);
  if (id.x < 8u) { qaRequestGatherPublish(vec3f(f32(id.x), 2.0, 3.0), vec3f(0.0, 1.0, 0.0), id.x % 12u); }
}
@compute @workgroup_size(1) fn gatherIdentityControl() {
  qaRequestGatherPixel = vec2u(42u, 7u);
  for (var i=0u; i<25u; i++) {
    qaRequestGatherPublish(vec3f(f32(i), 2.0, 3.0), vec3f(0.0, 1.0, 0.0), i % 12u);
  }
  qaRequestGatherControl.reserved = qaRequestGatherNext;
}`;
        const probe=await device.createComputePipelineAsync({layout:'auto',compute:{module:device.createShaderModule({code}),entryPoint:'gatherControl'}});
        const control=device.createBuffer({size:16+17*64,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});
        device.queue.writeBuffer(control,0,new Uint32Array([0,0,7,0]));
        const read=device.createBuffer({size:16+17*64,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
        try{
          const empty=probe.getBindGroupLayout(0),empty1=probe.getBindGroupLayout(1);
          const group=device.createBindGroup({layout:probe.getBindGroupLayout(2),entries:[{binding:0,resource:{buffer:control}}]});
          const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(probe);
          pass.setBindGroup(0,device.createBindGroup({layout:empty,entries:[]}));pass.setBindGroup(1,device.createBindGroup({layout:empty1,entries:[]}));
          pass.setBindGroup(2,group);pass.dispatchWorkgroups(5);pass.end();
          encoder.copyBufferToBuffer(control,0,read,0,16+17*64);
          device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
          const bytes=Buffer.from(read.getMappedRange().slice(0));read.unmap();await save('gather-control.bin',bytes);
          assert.equal(bytes.readUInt32LE(0),265);assert.equal(bytes.readUInt32LE(4),248);
          const identities=new Set();
          for(let slot=0;slot<17;slot++){
            const at=16+slot*64,id=bytes.readUInt32LE(at+32),ordinal=bytes.readUInt32LE(at+48),key=id+':'+ordinal;
            assert.ok(id<257&&!identities.has(key));identities.add(key);
            assert.ok(ordinal===0||id<8&&ordinal===1);assert.equal(bytes.readUInt32LE(at+52),7);
            assert.equal(bytes.readUInt32LE(at+36),7);assert.equal(bytes.readUInt32LE(at+40),id%12);
            assert.equal(bytes.readUInt32LE(at+44),0x41514752);assert.equal(bytes.readFloatLE(at),id);
          }
          report.gatherControl={admitted:265,stored:17,overflow:248,epoch:7,uniqueIdentities:identities.size};
          const identity=await device.createComputePipelineAsync({layout:'auto',compute:{module:device.createShaderModule({code}),entryPoint:'gatherIdentityControl'}});
          device.queue.writeBuffer(control,0,new Uint32Array([0,0,8,0]));
          const next=device.createCommandEncoder(),identityPass=next.beginComputePass();identityPass.setPipeline(identity);
          for(let index=0;index<3;index++)identityPass.setBindGroup(index,device.createBindGroup({layout:identity.getBindGroupLayout(index),
            entries:index===2?[{binding:0,resource:{buffer:control}}]:[]}));
          identityPass.dispatchWorkgroups(1);identityPass.end();next.copyBufferToBuffer(control,0,read,0,16+17*64);
          device.queue.submit([next.finish()]);await read.mapAsync(GPUMapMode.READ);
          let repeated;try{repeated=Buffer.from(read.getMappedRange().slice(0));}finally{read.unmap();}
          await save('gather-identity.bin',repeated);
          assert.deepEqual(Array.from(new Uint32Array(repeated.buffer,repeated.byteOffset,4)),[25,8,8,25]);
          for(let slot=0;slot<17;slot++){
            const at=16+slot*64;assert.equal(repeated.readUInt32LE(at+32),42);
            assert.equal(repeated.readUInt32LE(at+48),slot);assert.equal(repeated.readUInt32LE(at+52),8);
            assert.equal(repeated.readFloatLE(at),slot);assert.equal(repeated.readUInt32LE(at+40),slot%12);
          }
          report.identityControl={admitted:25,stored:17,overflow:8,epoch:8,terminalOrdinal:25,orderedOrdinals:true};
        }finally{read.destroy();control.destroy();}
      }
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope){scope=false;report.validationError=(await device.popErrorScope())?.message??null;}closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const [dawn,input,out,child]=process.argv.slice(2);assert.ok(dawn&&input&&out);
if(child==='child')await run(resolve(dawn),resolve(input),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(input),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}

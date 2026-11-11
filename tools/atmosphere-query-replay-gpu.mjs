import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

async function run(dawn,input,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const read=n=>readFile(join(input,'probe',n));
  const records=await read('query-samples-sun-0-horizon.bin'),uniforms=await read('query-uniforms-sun-0-horizon.bin'),field=await read('global-relief.bin');
  const contract=JSON.parse(await read('atmosphere-query-sample-contract.json'));
  assert.equal(contract.recordBytes,128);assert.equal(records.length,contract.recordCount*128);assert.equal(uniforms.length,496);
  const valid=[];for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259)valid.push(records.subarray(i,i+128));
  assert.ok(valid.length>0);const inputs=Buffer.concat(valid.map(r=>Buffer.concat([r.subarray(0,32),r.subarray(112,128)]))),expected=Buffer.alloc(valid.length*4);
  valid.forEach((r,i)=>expected.writeUInt32LE(r.readUInt32LE(56),i*4));
  await save('input.bin',inputs);await save('expected.bin',expected);await save('uniforms.bin',uniforms);await save('field.bin',field);
  const window={};vm.runInNewContext(await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),{window});
  const source=(await read('atmosphere-query-counters.wgsl')).toString()+`
struct QaReplayRay { ro:vec4f,rd:vec4f,sampleInfo:vec4u, }
@group(3) @binding(0) var<storage,read> qaReplayRays:array<QaReplayRay>;
@group(3) @binding(1) var<storage,read_write> qaReplayOutputs:array<f32>;
@compute @workgroup_size(64) fn qaReplayMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${valid.length}u){return;}let ray=qaReplayRays[gid.x];
  qaAtmosphereSamplePixel=ray.sampleInfo.xy;qaAtmosphereSampleEnabled=true;qaAtmosphereSampleNext=ray.sampleInfo.z;
  qaReplayOutputs[gid.x]=intersectGlobalReliefDistance(ray.ro.xyz,ray.rd.xyz,ray.ro.w,ray.rd.w);
}`;
  const code=window.EngineWgslModuleSelector.selectStageModuleSource(source,'qaReplayMain');await save('replay.wgsl',code);
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  const report={passed:false,records:valid.length,errors:[],scope:'Actual captured terrain rays only; no full-frame performance or ground-truth root acceptance'};
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter);
    assert.ok(!adapter.info.isFallbackAdapter);report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice(),resources=[],own=r=>(resources.push(r),r);let closing=false;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
    device.pushErrorScope('validation');let scope=true;
    try{
      const upload=(data,usage)=>{const b=own(device.createBuffer({size:data.length,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,data);return b;};
      const u=upload(uniforms,GPUBufferUsage.UNIFORM),r=upload(inputs,GPUBufferUsage.STORAGE);
      // Audited selected-source capacity, not an observed binding-size capture.
      const fieldCapacity=(16+2160*1080+2*602*602+7+2*(40+1025*1025))*4;
      assert.ok(field.length<=fieldCapacity);
      const f=own(device.createBuffer({size:fieldCapacity,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(f,0,field);
      report.field={packetBytes:field.length,bindingBytes:fieldCapacity,capacityProvenance:'Selected c458166de fixed-capacity formula, inferred not observed; descriptor patch identity requires separate audit'};
      const output=own(device.createBuffer({size:expected.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));
      const rb=own(device.createBuffer({size:expected.length,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const recordOutput=own(device.createBuffer({size:records.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));
      const recordRead=own(device.createBuffer({size:records.length,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      device.queue.writeBuffer(recordOutput,0,new Uint32Array(records.length/4).fill(0xdeadbeef));
      device.queue.writeBuffer(output,0,new Uint32Array(valid.length).fill(0x7fc00000));
      const module=device.createShaderModule({code});const info=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));
      await save('diagnostics.json',info);assert.ok(!info.some(m=>m.type==='error'));
      const begin=performance.now(),pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaReplayMain'}});
      report.pipelineWallMs=performance.now()-begin;
      const g0=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:u}},{binding:18,resource:{buffer:f}}]});
      const g1=device.createBindGroup({layout:pipeline.getBindGroupLayout(1),entries:[]});
      const g2=device.createBindGroup({layout:pipeline.getBindGroupLayout(2),entries:[{binding:1,resource:{buffer:recordOutput}}]});
      const g3=device.createBindGroup({layout:pipeline.getBindGroupLayout(3),entries:[{binding:0,resource:{buffer:r}},{binding:1,resource:{buffer:output}}]});
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,g0);pass.setBindGroup(1,g1);pass.setBindGroup(2,g2);pass.setBindGroup(3,g3);
      pass.dispatchWorkgroups(Math.ceil(valid.length/64));pass.end();encoder.copyBufferToBuffer(output,0,rb,0,expected.length);encoder.copyBufferToBuffer(recordOutput,0,recordRead,0,records.length);device.queue.submit([encoder.finish()]);
      await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save('actual.bin',actual);
      report.resultsByteExact=actual.equals(expected);
      await recordRead.mapAsync(GPUMapMode.READ);const actualRecords=Buffer.from(recordRead.getMappedRange().slice(0));recordRead.unmap();await save('actual-records.bin',actualRecords);await save('expected-records.bin',records);
      report.recordsByteExact=actualRecords.equals(records);
      assert.ok(report.resultsByteExact,'Standalone query replay must retain captured result bits');
      assert.ok(report.recordsByteExact,'Standalone replay must retain all128B records, not merely identical misses');
      const validation=await device.popErrorScope();scope=false;assert.equal(validation,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope){scope=false;report.validationError=(await device.popErrorScope())?.message??null;}
      for(const r of resources.reverse())r.destroy();report.resourcesDestroyed=resources.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const [dawn,input,out,child]=process.argv.slice(2);assert.ok(dawn&&input&&out);
if(child==='child')await run(resolve(dawn),resolve(input),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};
  const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(input),join(resolve(out),'probe'),'child'],
    {deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));
  console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}

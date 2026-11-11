import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {timeComputePair} from './helpers/timed-compute-pair.mjs';
import {elideOpaquePairParent} from '../shaders/webgpu/point-pair-parent-elision.mjs';

async function run(dawn,capture,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const read=n=>readFile(join(capture,'probe',n)),field=await read('global-relief.bin'),uniforms=await read('query-uniforms-sun-0-horizon.bin'),records=await read('query-samples-sun-0-horizon.bin');
  const plain=(await read('budget-candidate-atmosphere.wgsl')).toString(),baseline=(await read('atmosphere-query-counters.wgsl')).toString(),selectorSource=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const window={};vm.runInNewContext(selectorSource,{window});const selector=window.EngineWgslModuleSelector;
  const optimized=elideOpaquePairParent(plain,selector.functionRange),old=selector.functionRange(baseline,'globalReliefField'),normal=selector.functionRange(plain,'globalReliefField').text;
  const counter='\n  qaAtmosphereQueryCounters[8u] += 1u;';assert.equal(old.text.replace(counter,''),normal);
  const replacement=selector.functionRange(optimized,'globalReliefField').text.replace('{','{'+counter);
  const candidate=baseline.slice(0,old.start)+replacement+baseline.slice(old.end);
  const valid=[];for(let i=0;i<records.length;i+=128)if(records.readUInt32LE(i+124)===0x41515259)valid.push(records.subarray(i,i+128));assert.equal(valid.length,273);
  const inputs=Buffer.concat(valid.map(v=>Buffer.concat([v.subarray(0,32),v.subarray(112,128)]))),expected=Buffer.alloc(273*4);
  valid.forEach((v,i)=>expected.writeUInt32LE(v.readUInt32LE(56),i*4));
  const entry=`
struct QaReplayRay { ro:vec4f,rd:vec4f,sampleInfo:vec4u, }
@group(3) @binding(0) var<storage,read> qaReplayRays:array<QaReplayRay>;
@group(3) @binding(1) var<storage,read_write> qaReplayOutputs:array<f32>;
@compute @workgroup_size(64) fn qaReplayMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=273u){return;}let ray=qaReplayRays[gid.x];
  qaAtmosphereSamplePixel=ray.sampleInfo.xy;qaAtmosphereSampleEnabled=true;qaAtmosphereSampleNext=ray.sampleInfo.z;
  qaReplayOutputs[gid.x]=intersectGlobalReliefDistance(ray.ro.xyz,ray.rd.xyz,ray.ro.w,ray.rd.w);
}`;
  const codes=Object.fromEntries(Object.entries({baseline,candidate}).map(([k,v])=>[k,selector.selectStageModuleSource(v+entry,'qaReplayMain')]));
  await save('input.bin',inputs);await save('expected.bin',expected);await save('expected-records.bin',records);await save('uniforms.bin',uniforms);
  for(const[n,v]of Object.entries(codes))await save(n+'.wgsl',v);
  await save('builder.mjs',await readFile(new URL('../shaders/webgpu/point-pair-parent-elision.mjs',import.meta.url)));
  await save('driver.mjs',await readFile(fileURLToPath(import.meta.url)));await save('timing-helper.mjs',await readFile(new URL('helpers/timed-compute-pair.mjs',import.meta.url)));await save('selector.js',selectorSource);
  const sha=b=>createHash('sha256').update(b).digest('hex');
  const report={passed:false,errors:[],resourcesDestroyed:0,uniformsSha256:sha(uniforms),recordsSha256:sha(records),fieldSha256:sha(field),
    fieldBinding:{packetBytes:field.length,bindingBytes:20635844,provenance:'Selected-source inferred capacity, not GPU readback'},
    scope:'Instrumented captured query replay/component cost only; capped miss is not ground truth, no full RHI/FPS/production acceptance'};
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter&&adapter.features.has('timestamp-query'));report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query']}),resources=[],own=r=>(resources.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      const upload=(bytes,usage)=>{const b=own(device.createBuffer({size:bytes.length,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,bytes);return b;};
      const ub=upload(uniforms,GPUBufferUsage.UNIFORM),ib=upload(inputs,GPUBufferUsage.STORAGE),fb=own(device.createBuffer({size:20635844,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(fb,0,field);
      const roles={};
      for(const[name,code]of Object.entries(codes)){
        const module=device.createShaderModule({code}),info=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save(name+'-diagnostics.json',info);assert.ok(!info.some(m=>m.type==='error'));
        const started=performance.now(),pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaReplayMain'}}),pipelineWallMs=performance.now()-started;
        const output=own(device.createBuffer({size:expected.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(output,0,new Uint32Array(273).fill(0x7fc00000));
        const sample=own(device.createBuffer({size:records.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(sample,0,new Uint32Array(records.length/4).fill(0xdeadbeef));
        const rb=own(device.createBuffer({size:expected.length,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST})),sampleRead=own(device.createBuffer({size:records.length,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
        const entries=[[{binding:0,resource:{buffer:ub}},{binding:18,resource:{buffer:fb}}],[],[{binding:1,resource:{buffer:sample}}],[{binding:0,resource:{buffer:ib}},{binding:1,resource:{buffer:output}}]];
        roles[name]={pipeline,pipelineWallMs,output,sample,rb,sampleRead,groups:entries.map((entries,i)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(i),entries}))};
      }
      const timed=await timeComputePair({device,roles,workgroups:[5],dispatches:16,warm:16});
      await save('timestamps.bin',timed.raw);await save('timing-rows.json',timed.rows);report.timing={...timed,raw:undefined,rows:undefined};
      const e=device.createCommandEncoder();for(const r of Object.values(roles)){e.copyBufferToBuffer(r.output,0,r.rb,0,expected.length);e.copyBufferToBuffer(r.sample,0,r.sampleRead,0,records.length);}device.queue.submit([e.finish()]);
      report.exact={};report.pipelineWallMs={};
      for(const[name,r]of Object.entries(roles)){
        await r.rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(r.rb.getMappedRange().slice(0));r.rb.unmap();await save(name+'-actual.bin',actual);
        await r.sampleRead.mapAsync(GPUMapMode.READ);const samples=Buffer.from(r.sampleRead.getMappedRange().slice(0));r.sampleRead.unmap();await save(name+'-records.bin',samples);
        report.exact[name]={result:actual.equals(expected),records:samples.equals(records)};report.pipelineWallMs[name]=r.pipelineWallMs;
      }
      const a=timed.stats.baseline,b=timed.stats.candidate;report.costPass=b.medianMs<=a.medianMs*.9&&b.p95Ms<=a.p95Ms*1.05;
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);
      assert.ok(Object.values(report.exact).every(v=>v.result&&v.records),'All original128B records and result bits must match');assert.ok(report.costPass,'Material median and P95 gates required');report.passed=true;
    }finally{if(scope){scope=false;report.validationError=(await device.popErrorScope())?.message??null;}for(const r of resources.reverse())r.destroy();report.resourcesDestroyed=resources.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const[dawn,capture,out,child]=process.argv.slice(2);assert.ok(dawn&&capture&&out);
if(child==='child')await run(resolve(dawn),resolve(capture),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(capture),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}

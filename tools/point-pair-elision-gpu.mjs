import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {composedReliefFixture,composedReliefShader} from './composed-relief-probe.mjs';
import {elideOpaquePairParent} from '../shaders/webgpu/point-pair-parent-elision.mjs';

async function run(dawn,capture,reference,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const read=n=>readFile(join(capture,'probe',n)),uniforms=await read('query-uniforms-sun-0-horizon.bin'),records=await read('query-samples-sun-0-horizon.bin'),field=await read('global-relief.bin');
  const canonical=(await read('budget-candidate-atmosphere.wgsl')).toString(),selectorSource=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const window={};vm.runInNewContext(selectorSource,{window});const selector=window.EngineWgslModuleSelector;
  const fixture=composedReliefFixture(uniforms,records,field),candidate=elideOpaquePairParent(canonical,selector.functionRange);
  const inputs=await readFile(join(reference,'probe/input.bin')),expected=await readFile(join(reference,'probe/actual.bin'));
  assert.ok(inputs.equals(fixture.input));assert.equal(expected.length,fixture.cases.length*32);
  await save('input.bin',inputs);await save('expected.bin',expected);await save('uniforms.bin',uniforms);await save('cases.json',fixture.cases);await save('contexts.json',fixture.contexts);
  await save('builder.mjs',await readFile(new URL('../shaders/webgpu/point-pair-parent-elision.mjs',import.meta.url)));
  await save('fixture-helper.mjs',await readFile(new URL('composed-relief-probe.mjs',import.meta.url)));await save('selector.js',selectorSource);
  await save('driver.mjs',await readFile(fileURLToPath(import.meta.url)));
  const timingEntry=`
@compute @workgroup_size(64) fn qaFieldMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=${fixture.cases.length}u){return;}let c=qaCases[gid.x];
  qaOutput[gid.x].fieldParentAltitudeMask.x=globalReliefField(c.ro.xyz+c.rd.xyz*c.sampleTime.x);
}`;
  const codes={baseline:composedReliefShader(canonical,selectorSource,fixture.cases.length)+timingEntry,candidate:composedReliefShader(candidate,selectorSource,fixture.cases.length)+timingEntry};
  for(const[name,code]of Object.entries(codes))await save(name+'.wgsl',code);
  const sha=b=>createHash('sha256').update(b).digest('hex');
  const report={passed:false,errors:[],uniformsSha256:sha(uniforms),recordsSha256:sha(records),fieldSha256:sha(field),resourcesDestroyed:0,
    scope:'Same-input full-field scalar outputs and component GPU timestamps only; not ray traversal, complete RHI frame, startup or production acceptance'};
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);assert.ok(adapter.features.has('timestamp-query'));
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};const device=await adapter.requestDevice({requiredFeatures:['timestamp-query']});
    const resources=[],own=r=>(resources.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      const upload=(bytes,usage)=>{const b=own(device.createBuffer({size:bytes.length,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,bytes);return b;};
      const ub=upload(uniforms,GPUBufferUsage.UNIFORM),ib=upload(inputs,GPUBufferUsage.STORAGE),fb=own(device.createBuffer({size:20635844,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(fb,0,field);
      const roles={};
      for(const[name,code]of Object.entries(codes)){
        const module=device.createShaderModule({code}),info=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save(name+'-diagnostics.json',info);assert.ok(!info.some(m=>m.type==='error'));
        const start=performance.now(),qualification=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaComposedMain'}});
        const qualificationWallMs=performance.now()-start,timingStart=performance.now();
        const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaFieldMain'}}),pipelineWallMs=performance.now()-timingStart;
        const output=own(device.createBuffer({size:expected.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(output,0,new Uint32Array(expected.length/4).fill(0x7fc00000));
        const rb=own(device.createBuffer({size:expected.length,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
        roles[name]={pipeline,qualification,output,rb,pipelineWallMs,qualificationWallMs,
          g0:device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:ub}},{binding:18,resource:{buffer:fb}}]}),
          g1:device.createBindGroup({layout:pipeline.getBindGroupLayout(1),entries:[{binding:0,resource:{buffer:ib}},{binding:1,resource:{buffer:output}}]})};
      }
      const order=['baseline','candidate','candidate','baseline','baseline','candidate'],rows=[];
      const q=own(device.createQuerySet({type:'timestamp',count:96})),resolveBuffer=own(device.createBuffer({size:768,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC}));
      const timeRead=own(device.createBuffer({size:768,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));device.queue.writeBuffer(timeRead,0,new Uint8Array(768).fill(255));
      const e=device.createCommandEncoder();
      const dispatch=(name,descriptor,times)=>{const r=roles[name],p=e.beginComputePass(descriptor);p.setPipeline(r.pipeline);p.setBindGroup(0,r.g0);p.setBindGroup(1,r.g1);for(let i=0;i<times;i++)p.dispatchWorkgroups(Math.ceil(fixture.cases.length/64));p.end();};
      for(const name of ['baseline','candidate']){
        const r=roles[name],p=e.beginComputePass({label:'qualify-'+name});p.setPipeline(r.qualification);
        p.setBindGroup(0,device.createBindGroup({layout:r.qualification.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:ub}},{binding:18,resource:{buffer:fb}}]}));
        p.setBindGroup(1,device.createBindGroup({layout:r.qualification.getBindGroupLayout(1),entries:[{binding:0,resource:{buffer:ib}},{binding:1,resource:{buffer:r.output}}]}));
        p.dispatchWorkgroups(Math.ceil(fixture.cases.length/64));p.end();dispatch(name,{label:'warm-'+name},16);
      }
      for(const[cohort,name]of order.entries())for(let sample=0;sample<8;sample++){
        const index=rows.length;dispatch(name,{label:`pair-${cohort}-${name}-${sample}`,timestampWrites:{querySet:q,beginningOfPassWriteIndex:index*2,endOfPassWriteIndex:index*2+1}},16);
        rows.push({cohort,role:name,sample,begin:index*2,end:index*2+1});
      }
      e.resolveQuerySet(q,0,96,resolveBuffer,0);e.copyBufferToBuffer(resolveBuffer,0,timeRead,0,768);
      for(const r of Object.values(roles))e.copyBufferToBuffer(r.output,0,r.rb,0,expected.length);
      device.queue.submit([e.finish()]);
      const actuals={};
      for(const[name,r]of Object.entries(roles)){await r.rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(r.rb.getMappedRange().slice(0));r.rb.unmap();await save(name+'-actual.bin',actual);actuals[name]=actual;}
      await timeRead.mapAsync(GPUMapMode.READ);const raw=Buffer.from(timeRead.getMappedRange().slice(0));timeRead.unmap();await save('timestamps.bin',raw);await save('timing-rows.json',rows);
      const stats={};for(const name of Object.keys(roles)){
        const values=rows.filter(v=>v.role===name).map(v=>{const a=raw.readBigUInt64LE(v.begin*8),b=raw.readBigUInt64LE(v.end*8);assert.ok(b>a&&a!==0xffffffffffffffffn);return Number(b-a)/1e6/16;}).sort((a,b)=>a-b);
        const middle=Math.floor(values.length/2);
        stats[name]={medianMs:(values[middle-1]+values[middle])/2,p95Ms:values[Math.ceil(values.length*.95)-1],values,pipelineWallMs:roles[name].pipelineWallMs,qualificationWallMs:roles[name].qualificationWallMs};
      }
      report.timing={method:'Field-only entry; ABBAAB,8passes/cohort,16dispatches/pass; one physical input/resource set',stats};
      report.exact={baseline:actuals.baseline.equals(expected),candidate:actuals.candidate.equals(expected),pair:actuals.baseline.equals(actuals.candidate)};
      report.costPass=stats.candidate.medianMs<=stats.baseline.medianMs*.9&&stats.candidate.p95Ms<=stats.baseline.p95Ms*1.05;
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);
      assert.ok(Object.values(report.exact).every(Boolean),'Every32B record must remain bit-exact');assert.ok(report.costPass,'Material median gain and P95 gate required');report.passed=true;
    }finally{if(scope){scope=false;report.validationError=(await device.popErrorScope())?.message??null;}for(const r of resources.reverse())r.destroy();report.resourcesDestroyed=resources.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const[dawn,capture,reference,out,child]=process.argv.slice(2);assert.ok(dawn&&capture&&reference&&out);
if(child==='child')await run(resolve(dawn),resolve(capture),resolve(reference),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),resolve(capture),resolve(reference),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}

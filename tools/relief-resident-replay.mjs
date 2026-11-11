import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {reliefFieldGpuFixture} from './relief-field-gpu-probe.mjs';
import {reliefSplitEntries} from './relief-split-source.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';

async function run(dawn,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),Buffer.isBuffer(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const sampleCount=Number(process.env.AIR_RELIEF_REPLAY_SAMPLES??5);assert.ok(Number.isSafeInteger(sampleCount)&&sampleCount>=5&&sampleCount<=60);
  const telemetry=[],monitor=spawn('nvidia-smi',['--query-gpu=timestamp,pstate,clocks.current.graphics,clocks.current.memory,utilization.gpu,power.draw','--format=csv','-lms','50'],{windowsHide:true});
  let telemetryError=null;monitor.stdout.on('data',b=>telemetry.push(b));monitor.stderr.on('data',b=>telemetry.push(b));monitor.on('error',e=>{telemetryError=e.message;});
  const monitorDone=new Promise(resolve=>monitor.on('close',resolve));
  try{
  const archive=await readFile(new URL('../docs/evidence/relief-explicit-latitude-20261112.json.gz',import.meta.url));
  assert.equal(createHash('sha256').update(archive).digest('hex'),'62a9f1e201b97827cf013ce989f0525c13a675ea99094b7c82c91b173a0b19e1');
  const a=JSON.parse(gunzipSync(archive)),read=n=>Buffer.from(a.files[n],'base64'),referenceReport=JSON.parse(read('report.json'));
  const p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
  const e=loadRocketEvidence(new URL('../docs/evidence/relief-field-gpu-20261112/',import.meta.url),[]),original=e.blob(e.archive.cases.field.files['probe/contexts.json']);
  const field=parent('global-relief.bin'),uniform=parent('query-uniforms-sun-0-horizon.bin'),fixture=reliefFieldGpuFixture(field,JSON.parse(original));
  const batches=[];let bytes=0,queries=0;for(let i=0;i<referenceReport.adaptive.batches.length;i++){const input=read('adaptive-input-'+i+'.bin'),expected=read('adaptive-work-'+i+'.bin');assert.ok(input.length>0&&input.length%96===0);assert.equal(input.length,expected.length);queries+=input.length/96;bytes=Math.ceil(bytes/256)*256;batches.push({offset:bytes,input,expected});bytes+=input.length;}
  assert.equal(queries,referenceReport.adaptive.queries);const dispatches=batches.length*5;
  const packed=Buffer.alloc(Math.ceil(bytes/256)*256);for(const b of batches)b.input.copy(packed,b.offset);
  const report={passed:false,errors:[],samples:[],pipelines:{},scope:'Recorded adaptive workload replay in one submission, NOT GPU-generated queues, full frame, FPS or warm-clock controlled A/B'};
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);assert.ok(adapter.features.has('timestamp-query'));
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query']}),owned=[],own=r=>(owned.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      assert.ok(Math.max(field.length,fixture.packet.length,packed.length)<=device.limits.maxStorageBufferBindingSize);
      const entry=(binding,type,minBindingSize)=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type,minBindingSize}});
      const l0=device.createBindGroupLayout({entries:[entry(0,'uniform',496),entry(18,'read-only-storage',64)]}),l1=device.createBindGroupLayout({entries:[entry(0,'read-only-storage',64),entry(1,'read-only-storage',96),entry(2,'storage',96),entry(3,'uniform',16)]}),layout=device.createPipelineLayout({bindGroupLayouts:[l0,l1]});
      const pipelines={};for(const [key,entryPoint] of Object.entries(reliefSplitEntries)){
        const start=performance.now(),module=device.createShaderModule({code:read(key+'.wgsl').toString()}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));assert.ok(!messages.some(m=>m.type==='error'));
        pipelines[key]=await device.createComputePipelineAsync({layout,compute:{module,entryPoint}});report.pipelines[key]={prepareMs:performance.now()-start,messages};
      }
      const upload=(data,usage=GPUBufferUsage.STORAGE)=>{const b=own(device.createBuffer({size:data.length,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,data);return b;};
      const ub=upload(uniform,GPUBufferUsage.UNIFORM),fb=upload(field),hb=upload(fixture.packet),ib=upload(packed),wb=own(device.createBuffer({size:packed.length,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC}));
      const roles=[0,1].map(v=>upload(Buffer.from(new Uint32Array([v,0,0,0]).buffer),GPUBufferUsage.UNIFORM));
      const rb=own(device.createBuffer({size:packed.length,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST})),query=own(device.createQuerySet({type:'timestamp',count:2})),qb=own(device.createBuffer({size:16,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC})),qr=own(device.createBuffer({size:16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
      const group=(layout,entries)=>device.createBindGroup({layout,entries:entries.map(([binding,buffer,offset=0,size=buffer.size])=>({binding,resource:{buffer,offset,size}}))});
      const g0=group(l0,[[0,ub],[18,fb]]);
      const groups=batches.map(b=>roles.map(role=>group(l1,[[0,hb],[1,ib,b.offset,b.input.length],[2,wb,b.offset,b.input.length],[3,role]])));
      for(let sample=0;sample<sampleCount;sample++){
        const encoder=device.createCommandEncoder();let index=0;
        for(let i=0;i<batches.length;i++)for(const [key,role] of [['radial',0],['point',0],['parent',0],['point',1],['compose',0]]){
          const timestampWrites=index===0?{querySet:query,beginningOfPassWriteIndex:0}:index===dispatches-1?{querySet:query,endOfPassWriteIndex:1}:undefined;
          const pass=encoder.beginComputePass(timestampWrites?{timestampWrites}:{});pass.setPipeline(pipelines[key]);pass.setBindGroup(0,g0);pass.setBindGroup(1,groups[i][role]);pass.dispatchWorkgroups(Math.ceil(batches[i].input.length/96/64));pass.end();index++;
        }
        assert.equal(index,dispatches);encoder.copyBufferToBuffer(wb,0,rb,0,packed.length);encoder.resolveQuerySet(query,0,2,qb,0);encoder.copyBufferToBuffer(qb,0,qr,0,16);device.queue.submit([encoder.finish()]);
        await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save('work-'+sample+'.bin',actual);
        for(const b of batches)assert.ok(actual.subarray(b.offset,b.offset+b.expected.length).equals(b.expected));
        await qr.mapAsync(GPUMapMode.READ);const ticks=Buffer.from(qr.getMappedRange().slice(0));qr.unmap();await save('ticks-'+sample+'.bin',ticks);assert.ok(ticks.readBigUInt64LE(8)>=ticks.readBigUInt64LE(0));report.samples.push({gpuMs:Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6,queries,dispatches});
      }
      const validation=await device.popErrorScope();scope=false;assert.equal(validation,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope)report.validationError=(await device.popErrorScope())?.message??null;for(const r of owned.reverse())r.destroy();report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
  }finally{monitor.kill();await monitorDone;await save('telemetry.csv',Buffer.concat(telemetry));await save('telemetry-status.json',{error:telemetryError});}
}
const[dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
if(child==='child')await run(resolve(dawn),resolve(out));else{
  await mkdir(resolve(out));const logs={stdout:[],stderr:[]},owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),'child'],{deadlineMs:180000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
}

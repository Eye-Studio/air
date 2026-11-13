import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {reliefFieldGpuFixture} from './relief-field-gpu-probe.mjs';
import {reliefSplitEntries,reliefSplitSources} from './relief-split-source.mjs';
import {checkReliefSplit,checkReliefSplitChannels,checkReliefSplitSamples} from './relief-split-check.mjs';
import {decodeReliefSplitTimestamps,checkReliefMissingCamera} from './relief-split-profile.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {createReliefWavefront} from './relief-wavefront.mjs';
import {packReliefWavefront,decodeReliefWavefront} from './relief-wavefront-packet.mjs';
async function run(dawn,out){
  assert.ok(process.env.AIR_RELIEF_CANONICAL_GRAPH===undefined||['0','1'].includes(process.env.AIR_RELIEF_CANONICAL_GRAPH));
  const canonicalGraph=process.env.AIR_RELIEF_CANONICAL_GRAPH==='1';
  const portableAngles=process.env.AIR_RELIEF_PORTABLE_ANGLES==='1';
  assert.ok(process.env.AIR_RELIEF_TIGHT_SMOOTHSTEP===undefined||['0','1'].includes(process.env.AIR_RELIEF_TIGHT_SMOOTHSTEP));
  const tightSmoothstep=process.env.AIR_RELIEF_TIGHT_SMOOTHSTEP==='1';
  assert.ok(process.env.AIR_RELIEF_FINITE_PARENT===undefined||['0','1'].includes(process.env.AIR_RELIEF_FINITE_PARENT));
  const finiteParentLongitude=process.env.AIR_RELIEF_FINITE_PARENT==='1';
  assert.ok(process.env.AIR_RELIEF_EXACT_PARENT===undefined||['0','1'].includes(process.env.AIR_RELIEF_EXACT_PARENT));
  const exactParentRange=process.env.AIR_RELIEF_EXACT_PARENT==='1';
  assert.ok(!exactParentRange||(canonicalGraph&&portableAngles&&tightSmoothstep&&finiteParentLongitude),'Exact parent requires complete bounded candidate');
  assert.ok(!finiteParentLongitude||(canonicalGraph&&portableAngles&&tightSmoothstep),'Finite parent requires explicit portable tight full-mix candidate');
  assert.ok(!tightSmoothstep||canonicalGraph,'Tight smoothstep requires full-mix mode');
  assert.ok(!portableAngles||canonicalGraph,'Portable angles require full-mix mode');
  const canonicalRayDiagnostic=process.env.AIR_RELIEF_CANONICAL_RAY_DIAGNOSTIC==='1';
  const diagnosticQueryBudget=process.env.AIR_RELIEF_QUERY_BUDGET===undefined?8:Number(process.env.AIR_RELIEF_QUERY_BUDGET);
  assert.ok(Number.isSafeInteger(diagnosticQueryBudget)&&diagnosticQueryBudget>=1&&diagnosticQueryBudget<=128,'Bounded diagnostic query budget required');
  assert.ok(process.env.AIR_RELIEF_QUERY_BUDGET===undefined||(canonicalRayDiagnostic&&tightSmoothstep&&finiteParentLongitude),
    'Explicit diagnostic budget requires tight finite-parent candidate');
  assert.ok(!canonicalRayDiagnostic||(canonicalGraph&&process.env.AIR_RELIEF_WAVEFRONT==='1'),'Canonical ray diagnostic requires explicit canonical wavefront');
  if(canonicalGraph&&process.env.AIR_RELIEF_WAVEFRONT==='1')assert.ok(canonicalRayDiagnostic,'Canonical adaptive integration is not yet qualified');
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'}),sha=b=>createHash('sha256').update(b).digest('hex');
  const e=loadRocketEvidence(new URL('../docs/evidence/'+(portableAngles?'relief-portable-full-mix-20261112':canonicalGraph?'relief-canonical-field-20261112':'relief-field-gpu-20261112')+'/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]),ref=n=>e.blob(e.archive.cases.field.files['probe/'+n]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
  const field=parent('global-relief.bin'),uniform=ref('uniform.bin'),original=ref('contexts.json'),reference=ref('actual.bin'),fixture=reliefFieldGpuFixture(field,JSON.parse(original));
  const canonical=parent('budget-candidate-atmosphere.wgsl').toString(),selector=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),cellTightening=process.env.AIR_RELIEF_CELL==='1',diagnostics=process.env.AIR_RELIEF_DIAG==='1',asinUnion=process.env.AIR_RELIEF_ASIN_UNION==='1',atanReserve=process.env.AIR_RELIEF_ATAN_RESERVE==='1',asinPartition=process.env.AIR_RELIEF_ASIN_PARTITION==='1',explicitLatitude=process.env.AIR_RELIEF_EXPLICIT_LATITUDE==='1',sources=reliefSplitSources(canonical,selector,{cellTightening,diagnostics,asinUnion,atanReserve,asinPartition,explicitLatitude,canonicalGraph,portableAngles,tightSmoothstep,finiteParentLongitude,exactParentRange,envelopeCover:canonicalGraph});
  const report={passed:false,errors:[],resourcesDestroyed:0,inputs:{field:sha(field),uniform:sha(uniform),input:sha(fixture.input),hierarchy:sha(fixture.packet),reference:sha(reference)},pipelines:{},samples:[],scope:'Five-dispatch/four-pipeline exact field-bound component and GPU timestamp profile; not continuous-ray traversal, full-RHI frame, ordinary FPS, cold cache or production acceptance'};
  if(canonicalGraph){report.canonicalGraph=true;report.referenceArchiveSha256=e.manifest.sha256;}
  if(portableAngles)report.portableAngles=true;
  if(tightSmoothstep)report.tightSmoothstep=true;
  if(finiteParentLongitude)report.finiteParentLongitude=true;
  if(exactParentRange)report.exactParentRange=true;
  if(canonicalRayDiagnostic)report.canonicalRayDiagnostic={maxQueries:diagnosticQueryBudget,maxDepth:32,minSpan:0.25,scope:'273 sampled actual Sun rays, not full frame or continuous-proof acceptance'};
  for(const[k,v]of Object.entries(sources))await save(k+'.wgsl',v);await save('input.bin',fixture.input);
  const snapshots={};for(const path of ['shaders/webgpu/relief-query-stages.mjs','tools/relief-split-source.mjs','tools/relief-split-check.mjs','tools/relief-split-gpu.mjs'])snapshots[path]=(await readFile(new URL('../'+path,import.meta.url))).toString();await save('sources.json',snapshots);
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};report.timestampSupported=adapter.features.has('timestamp-query');report.correctnessOnly=!report.timestampSupported;
    const device=await adapter.requestDevice({requiredFeatures:report.timestampSupported?['timestamp-query']:[]}),owned=[],own=r=>(owned.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      const visibility=GPUShaderStage.COMPUTE,entry=(binding,type,minBindingSize)=>({binding,visibility,buffer:{type,minBindingSize}});
      const b0=device.createBindGroupLayout({entries:[entry(0,'uniform',496),entry(18,'read-only-storage',64)]}),b1=device.createBindGroupLayout({entries:[entry(0,'read-only-storage',64),entry(1,'read-only-storage',96),entry(2,'storage',96),entry(3,'uniform',16)]});
      const layout=device.createPipelineLayout({bindGroupLayouts:[b0,b1]}),pipelines={};
      for(const[k,code]of Object.entries(sources)){
        const start=performance.now(),module=device.createShaderModule({code}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save(k+'-diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));const moduleMs=performance.now()-start;
        pipelines[k]=await device.createComputePipelineAsync({layout,compute:{module,entryPoint:k==='diagnostic'?'airReliefParentDiagnostic':k==='scalar'?'airReliefExplicitScalar':reliefSplitEntries[k]}});report.pipelines[k]={moduleMs,prepareMs:performance.now()-start,sourceBytes:Buffer.byteLength(code)};
      }
      assert.ok(Math.max(field.length,fixture.packet.length,fixture.input.length,fixture.rows.length*96)<=device.limits.maxStorageBufferBindingSize);
      const upload=(b,usage=GPUBufferUsage.STORAGE)=>{const r=own(device.createBuffer({size:b.length,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(r,0,b);return r;};
      const ub=upload(uniform,GPUBufferUsage.UNIFORM),fb=upload(field),hb=upload(fixture.packet),ib=upload(fixture.input),size=fixture.rows.length*96;
      const work=own(device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(work,0,new Uint32Array(size/4).fill(0x7fc00000));
      const role0=upload(Buffer.from(new Uint32Array([0,0,0,0]).buffer),GPUBufferUsage.UNIFORM),role1=upload(Buffer.from(new Uint32Array([1,0,0,0]).buffer),GPUBufferUsage.UNIFORM);
      const rb=own(device.createBuffer({size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const group=(layout,entries)=>device.createBindGroup({layout,entries:entries.map(([binding,buffer])=>({binding,resource:{buffer}}))});
      const g0=group(b0,[[0,ub],[18,fb]]),actorGroup=group(b1,[[0,hb],[1,ib],[2,work],[3,role0]]),cameraGroup=group(b1,[[0,hb],[1,ib],[2,work],[3,role1]]);
      let query,resolveBuffer,queryRead;
      if(report.timestampSupported){query=own(device.createQuerySet({type:'timestamp',count:10}));resolveBuffer=own(device.createBuffer({size:80,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC}));queryRead=own(device.createBuffer({size:80,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));}
      const stages=[['radial','radial',actorGroup],['actor','point',actorGroup],['parent','parent',actorGroup],['camera','point',cameraGroup],['compose','compose',actorGroup]];
      async function dispatch(negative=false){
        const start=performance.now(),encoder=device.createCommandEncoder();let index=0;
        for(const[name,key,g1]of stages){
          if(negative&&name==='camera')continue;
          const descriptor=!negative&&query?{timestampWrites:{querySet:query,beginningOfPassWriteIndex:index*2,endOfPassWriteIndex:index*2+1}}:{};
          const pass=encoder.beginComputePass(descriptor);pass.setPipeline(pipelines[key]);pass.setBindGroup(0,g0);pass.setBindGroup(1,g1);pass.dispatchWorkgroups(Math.ceil(fixture.rows.length/64));pass.end();index++;
        }
        encoder.copyBufferToBuffer(work,0,rb,0,size);if(!negative&&query){encoder.resolveQuerySet(query,0,10,resolveBuffer,0);encoder.copyBufferToBuffer(resolveBuffer,0,queryRead,0,80);}device.queue.submit([encoder.finish()]);
        await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();let timestamps=null,gpuMs=null;
        if(!negative&&query){await queryRead.mapAsync(GPUMapMode.READ);timestamps=Buffer.from(queryRead.getMappedRange().slice(0));queryRead.unmap();gpuMs=decodeReliefSplitTimestamps(timestamps);}
        return{actual,timestamps,gpuMs,submitReadbackWallMs:performance.now()-start};
      }
      for(let i=0;i<5;i++){
        const result=await dispatch();await save('work-'+i+'.bin',result.actual);if(result.timestamps)await save('timestamps-'+i+'.bin',result.timestamps);
        let checked;
        if(tightSmoothstep)checked=checkReliefSplitSamples(result.actual,reference);
        else if(!cellTightening&&!asinUnion&&!atanReserve&&!asinPartition&&!explicitLatitude)checked=checkReliefSplit(result.actual,reference);
        else{
          let enclosed=0;for(let row=0;row<fixture.rows.length;row++){
            const at=row*96,policy=result.actual.readUInt32LE(at+64);assert.ok(policy<=2);
            if(!policy)continue;const lo=result.actual.readFloatLE(at),hi=result.actual.readFloatLE(at+4);assert.ok(Number.isFinite(lo)&&Number.isFinite(hi)&&lo<=hi);
            for(let k=0;k<5;k++){const scalar=reference.readFloatLE(row*240+80+k*32);assert.ok(lo<=scalar&&scalar<=hi,'Cell enclosure lost reference sample');enclosed++;}
          }checked={enclosed};
        }
        report.samples.push({phase:i===0?'first':'steady',gpuMs:result.gpuMs,submitReadbackWallMs:result.submitReadbackWallMs,checked});
      }
      if(tightSmoothstep||!cellTightening&&!asinUnion&&!atanReserve&&!asinPartition&&!explicitLatitude){const negative=await dispatch(true);await save('missing-camera.bin',negative.actual);
      report.missingCameraSuppressed=checkReliefMissingCamera(negative.actual,reference).suppressed;assert.equal(report.missingCameraSuppressed,canonicalGraph?1611:1094);}
      report.cellTightening=cellTightening;
      report.asinUnion=asinUnion;
      report.atanReserve=atanReserve;
      report.asinPartition=asinPartition;
      report.explicitLatitude=explicitLatitude;
      if(explicitLatitude){
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipelines.scalar);pass.setBindGroup(0,g0);pass.setBindGroup(1,actorGroup);pass.dispatchWorkgroups(Math.ceil(fixture.rows.length/64));pass.end();encoder.copyBufferToBuffer(work,0,rb,0,size);device.queue.submit([encoder.finish()]);
        await rb.mapAsync(GPUMapMode.READ);const scalar=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save('explicit-scalar.bin',scalar);
        const bounds=await readFile(join(out,'work-0.bin'));let changed=0,maxAbsDelta=0,enclosed=0;
        for(let i=0;i<fixture.rows.length;i++){
          assert.equal(scalar.readUInt32LE(i*96+80),0x5343414c);
          for(let k=0;k<5;k++){
            const value=scalar.readFloatLE(i*96+k*4),old=reference.readFloatLE(i*240+80+k*32);assert.ok(Number.isFinite(value));
            if(value!==old)changed++;maxAbsDelta=Math.max(maxAbsDelta,Math.abs(value-old));
            if(bounds.readUInt32LE(i*96+64)>0){assert.ok(value>=bounds.readFloatLE(i*96)&&value<=bounds.readFloatLE(i*96+4),'New graph scalar outside its enclosure');enclosed++;}
          }
        }
        report.explicitScalar={samples:fixture.rows.length*5,changed,maxAbsDelta,enclosed};
      }
      if(diagnostics){
        const root=resolve('.air-agents/relief-wavefront-gpu-20261112/probe'),records=[],tickets=[];
        for(const n of [0,6,12,17,18]){
          const input=await readFile(join(root,'adaptive-input-'+n+'.bin')),old=await readFile(join(root,'adaptive-work-'+n+'.bin')),ticket=JSON.parse(await readFile(join(root,'adaptive-ticket-'+n+'.json')));
          let chosen=0;for(let row=0;row<ticket.length&&chosen<32;row++)if(old.readUInt32LE(row*96+64)===0||old.readFloatLE(row*96)<=0){records.push(input.subarray(row*96,row*96+96));tickets.push({batch:n,row,...ticket[row]});chosen++;}
        }
        const input=Buffer.concat(records),size=input.length;assert.ok(size>0&&size<=fixture.input.length);device.queue.writeBuffer(ib,0,input);
        const dg=device.createBindGroup({layout:b1,entries:[[0,hb,fixture.packet.length],[1,ib,size],[2,work,size],[3,role0,16]].map(([binding,buffer,size])=>({binding,resource:{buffer,size}}))});
        const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipelines.diagnostic);pass.setBindGroup(0,g0);pass.setBindGroup(1,dg);pass.dispatchWorkgroups(Math.ceil(records.length/64));pass.end();encoder.copyBufferToBuffer(work,0,rb,0,size);device.queue.submit([encoder.finish()]);
        await rb.mapAsync(GPUMapMode.READ);const output=Buffer.from(rb.getMappedRange(0,size).slice(0));rb.unmap();
        for(let i=0;i<records.length;i++)assert.equal(output.readUInt32LE(i*96+80),0x44494147);
        await save('diagnostic-input.bin',input);await save('diagnostic-work.bin',output);await save('diagnostic-tickets.json',tickets);report.diagnosticRecords=records.length;
      }
      // Optional real-ray adaptive workload; never changes the retained fixed
      // cohort qualification or interprets an exhausted ray as a clear miss.
      if(process.env.AIR_RELIEF_WAVEFRONT==='1'){
        const raw=parent('query-samples-sun-0-horizon.bin'),rays=[];
        for(let at=0;at<raw.length;at+=128)if(raw.readUInt32LE(at+124)===0x41515259)
          rays.push({origin:[0,4,8].map(k=>raw.readFloatLE(at+k)),direction:[16,20,24].map(k=>raw.readFloatLE(at+k)),lo:raw.readFloatLE(at+32),hi:raw.readFloatLE(at+36)});
        assert.equal(rays.length,273);const maxQueries=canonicalRayDiagnostic?diagnosticQueryBudget:128,scheduler=createReliefWavefront(rays,{epoch:1,maxQueries}),batches=[];
        for(let n=0;;n++){
          const batch=scheduler.take(fixture.rows.length);if(!batch.length)break;
          const input=packReliefWavefront(batch,rays,fixture.bases),byteSize=input.length;
          device.queue.writeBuffer(ib,0,input);
          const make=role=>device.createBindGroup({layout:b1,entries:[[0,hb,fixture.packet.length],[1,ib,byteSize],[2,work,byteSize],[3,role,16]].map(([binding,buffer,size])=>({binding,resource:{buffer,size}}))});
          const ag=make(role0),cg=make(role1),encoder=device.createCommandEncoder();
          for(let k=0;k<stages.length;k++){
            const [name,key]=stages[k],pass=encoder.beginComputePass(query?{timestampWrites:{querySet:query,beginningOfPassWriteIndex:k*2,endOfPassWriteIndex:k*2+1}}:{});
            pass.setPipeline(pipelines[key]);pass.setBindGroup(0,g0);pass.setBindGroup(1,name==='camera'?cg:ag);pass.dispatchWorkgroups(Math.ceil(batch.length/64));pass.end();
          }
          encoder.copyBufferToBuffer(work,0,rb,0,byteSize);
          if(query){encoder.resolveQuerySet(query,0,10,resolveBuffer,0);encoder.copyBufferToBuffer(resolveBuffer,0,queryRead,0,80);}
          device.queue.submit([encoder.finish()]);await rb.mapAsync(GPUMapMode.READ);const bytes=Buffer.from(rb.getMappedRange(0,byteSize).slice(0));rb.unmap();
          let gpuMs=null;if(query){await queryRead.mapAsync(GPUMapMode.READ);const ticks=Buffer.from(queryRead.getMappedRange().slice(0));queryRead.unmap();gpuMs=decodeReliefSplitTimestamps(ticks);await save('adaptive-timestamps-'+n+'.bin',ticks);}
          await save('adaptive-input-'+n+'.bin',input);await save('adaptive-work-'+n+'.bin',bytes);await save('adaptive-ticket-'+n+'.json',batch);
          if(canonicalRayDiagnostic){checkReliefSplitChannels(bytes);for(let at=0;at<bytes.length;at+=96)assert.notEqual(bytes.readUInt32LE(at+64),1,'Canonical adaptive query cannot use opaque policy');}
          scheduler.complete(batch,decodeReliefWavefront(batch,bytes));batches.push({queries:batch.length,gpuMs});
        }
        const final=scheduler.snapshot();assert.ok(final.every(s=>s.status!=='pending'&&s.queries<=maxQueries));
        for(const s of final){const leaves=s.leaves.sort((a,b)=>a.lo-b.lo);assert.equal(leaves[0].lo,s.lo);assert.equal(leaves.at(-1).hi,s.hi);for(let i=1;i<leaves.length;i++)assert.equal(leaves[i-1].hi,leaves[i].lo);}
        report.adaptive={rays:rays.length,batches,queries:final.reduce((v,s)=>v+s.queries,0),clear:final.filter(s=>s.status==='clear').length,unknown:final.filter(s=>s.status==='unknown').length};
        await save('adaptive-rays.json',rays);await save('adaptive-final.json',final);
      }
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope)report.validationError=(await device.popErrorScope())?.message??null;for(const r of owned.reverse())r.destroy();report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const[dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
if(child==='child')await run(resolve(dawn),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),'child'],{deadlineMs:180000,onOutput:(k,b)=>logs[k].push(b)});for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}

import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {gunzipSync} from 'node:zlib';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {reliefFieldGpuFixture} from './relief-field-gpu-probe.mjs';
import {reliefSplitSources,reliefSplitEntries} from './relief-split-source.mjs';
import {reliefQueueControllerWgsl} from '../shaders/webgpu/relief-queue-controller.mjs';
import {reliefQueueParallelWgsl} from '../shaders/webgpu/relief-queue-parallel.mjs';
import {withReliefWorkIdentity} from '../shaders/webgpu/relief-work-identity.mjs';
import {packReliefWavefront} from './relief-wavefront-packet.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {createHash} from 'node:crypto';
async function run(dawn,out){
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||Buffer.isBuffer(v)?v:JSON.stringify(v,null,2),{flag:'wx'});
  const capture=await readFile(new URL('../docs/evidence/relief-explicit-latitude-20261112.json.gz',import.meta.url));assert.equal(createHash('sha256').update(capture).digest('hex'),'62a9f1e201b97827cf013ce989f0525c13a675ea99094b7c82c91b173a0b19e1');
  const archive=JSON.parse(gunzipSync(capture)),ref=n=>Buffer.from(archive.files[n],'base64'),rays=JSON.parse(ref('adaptive-rays.json'));assert.equal(rays.length,273);
  const parent=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]),p=n=>parent.blob(parent.archive.cases.attribution.files['probe/'+n]);
  const old=loadRocketEvidence(new URL('../docs/evidence/relief-field-gpu-20261112/',import.meta.url),[]),field=p('global-relief.bin'),uniform=p('query-uniforms-sun-0-horizon.bin'),fixture=reliefFieldGpuFixture(field,JSON.parse(old.blob(old.archive.cases.field.files['probe/contexts.json'])));
  const parallel=process.env.AIR_RELIEF_QUEUE_PARALLEL==='1';
  const contacts=process.env.AIR_RELIEF_QUEUE_CONTACTS==='1',workIdentity=contacts||process.env.AIR_RELIEF_QUEUE_IDENTITIES==='1';assert.ok(!workIdentity||parallel);
  const selector=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8'),sources=reliefSplitSources(p('budget-candidate-atmosphere.wgsl').toString(),selector,{explicitLatitude:true,atanReserve:true,queueGuard:true,typedQueue:parallel,workIdentity});
  // The scalar qualification pass is separate; only the four guarded stages run.
  const controllerSource=workIdentity?withReliefWorkIdentity(reliefQueueParallelWgsl):parallel?reliefQueueParallelWgsl:reliefQueueControllerWgsl;
  delete sources.scalar;for(const[k,v]of Object.entries(sources))await save(k+'.wgsl',v);await save('controller.wgsl',controllerSource);await save('rays.json',rays);
  const capacity=65536,rounds=32,size=capacity*96,report={passed:false,errors:[],pipelines:{},samples:[],scope:'Actual bounded GPU-generated adaptive queues, OFF QA; not full RHI, images, FPS or platform acceptance'};
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);assert.ok(adapter.features.has('timestamp-query'));
    report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    const device=await adapter.requestDevice({requiredFeatures:['timestamp-query']}),owned=[],own=r=>(owned.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      assert.ok(Math.max(size,field.length,fixture.packet.length)<=device.limits.maxStorageBufferBindingSize);
      const ent=(binding,type,minBindingSize)=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type,minBindingSize}}),l0=device.createBindGroupLayout({entries:[ent(0,'uniform',496),ent(18,'read-only-storage',64)]}),l1=device.createBindGroupLayout({entries:[ent(0,'read-only-storage',64),ent(1,'read-only-storage',96),ent(2,'storage',96),ent(3,'uniform',16),ent(4,'read-only-storage',32),...(workIdentity?[ent(5,'storage',96)]:[])]}),layout=device.createPipelineLayout({bindGroupLayouts:[l0,l1]}),pipelines={};
      async function compile(key,code,entryPoint,layout){const start=performance.now(),module=device.createShaderModule({code}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save(key+'-diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));const pipeline=await device.createComputePipelineAsync({layout,compute:{module,entryPoint}});report.pipelines[key]={prepareMs:performance.now()-start};return pipeline;}
      for(const[k,code]of Object.entries(sources))pipelines[k]=await compile(k,code,reliefSplitEntries[k],layout);
      const cl=device.createBindGroupLayout({entries:[ent(0,'read-only-storage',96),ent(1,'read-only-storage',96),ent(2,'storage',96),ent(3,'read-only-storage',32),ent(4,'storage',32),ent(5,'storage',16),ent(6,'uniform',32),...(workIdentity?[ent(7,'read-only-storage',96)]:[])]}),controllerLayout=device.createPipelineLayout({bindGroupLayouts:[cl]});
      const controller=await compile('controller',controllerSource,parallel?'airQueueProcess':'airReliefQueueController',controllerLayout);
      const controllerInit=parallel?await compile('queue-init',controllerSource,'airQueueInit',controllerLayout):null,controllerFinalize=parallel?await compile('queue-finalize',controllerSource,'airQueueFinalize',controllerLayout):null;
      const buffer=(size,usage)=>own(device.createBuffer({size,usage})),upload=(data,usage=GPUBufferUsage.STORAGE)=>{const b=buffer(data.length,usage|GPUBufferUsage.COPY_DST);device.queue.writeBuffer(b,0,data);return b;};
      const ub=upload(uniform,GPUBufferUsage.UNIFORM),fb=upload(field),hb=upload(fixture.packet),cases=[0,1].map(()=>buffer(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST)),work=buffer(size,GPUBufferUsage.STORAGE|(workIdentity?GPUBufferUsage.COPY_SRC:0)),controls=[0,1].map(()=>buffer(32,GPUBufferUsage.STORAGE|GPUBufferUsage.INDIRECT|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC)),rs=buffer(rays.length*16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC),policy=buffer(32,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),roles=[0,1].map(v=>upload(Buffer.from(new Uint32Array([v,0,0,0]).buffer),GPUBufferUsage.UNIFORM));
      const tags=workIdentity?buffer(size,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC):null,identityReadback=contacts?buffer(rays.length*96*2,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ):null;
      const logBytes=rounds*32,resultBytes=logBytes+64+rays.length*16,log=buffer(resultBytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC),readback=buffer(resultBytes,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),query=own(device.createQuerySet({type:'timestamp',count:2})),qb=buffer(16,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC),qr=buffer(16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
      const group=(layout,buffers)=>device.createBindGroup({layout,entries:buffers.map(([binding,buffer,size=buffer.size])=>({binding,resource:{buffer,size}}))}),g0=group(l0,[[0,ub],[18,fb]]),stageGroups=cases.map((c,i)=>roles.map(role=>group(l1,[[0,hb],[1,c],[2,work],[3,role],[4,controls[i]],...(tags?[[5,tags]]:[])]))),controllerGroups=cases.map((c,i)=>group(controller.getBindGroupLayout(0),[[0,c],[1,work],[2,cases[1-i]],[3,controls[i]],[4,controls[1-i]],[5,rs],[6,policy],...(tags?[[7,tags]]:[])]));
      const limitedGroups=cases.map((c,i)=>group(controller.getBindGroupLayout(0),[[0,c],[1,work],[2,cases[1-i],512*96],[3,controls[i]],[4,controls[1-i]],[5,rs],[6,policy],...(tags?[[7,tags]]:[])]));
      const negativeSuite=process.env.AIR_RELIEF_QUEUE_NEGATIVES==='1';
      const variants=contacts?['normal','inside','stale-work','capacity','epoch','round-limit','changed-input']:negativeSuite?['normal','capacity','epoch','round-limit','changed-input']:Array(5).fill('normal');
      for(let sample=0;sample<variants.length;sample++){
        const variant=variants[sample],sampleRounds=variant==='round-limit'?1:rounds;
        const epoch=7+sample,ticket=rays.map((r,ray)=>({ray,lo:r.lo,hi:r.hi})),input=packReliefWavefront(ticket,rays,fixture.bases),states=Buffer.alloc(rays.length*16),initial=Buffer.alloc(32),params=Buffer.alloc(32);
        for(let i=0;i<rays.length;i++){input.writeUInt32LE(i,i*96+12);input.writeUInt32LE(epoch,i*96+44);states.writeUInt32LE(1,i*16);states.writeUInt32LE(epoch,i*16+12);}
        initial.writeUInt32LE(rays.length,0);initial.writeUInt32LE(epoch,4);[Math.ceil(rays.length/64),1,1,0].forEach((v,k)=>initial.writeUInt32LE(v,16+k*4));[epoch,128,32,rays.length].forEach((v,k)=>params.writeUInt32LE(v,k*4));params.writeFloatLE(.25,16);
        if(variant==='epoch')initial.writeUInt32LE(epoch-1,4);
        if(variant==='changed-input')input.writeFloatLE(input.readFloatLE(8)+1000,8);
        if(variant==='inside'){
          const index=fixture.rows.findIndex(c=>c.name==='inside-control');assert.ok(index>=0);const c=fixture.rows[index];
          c.origin.forEach((v,k)=>input.writeFloatLE(v,k*4));c.direction.forEach((v,k)=>input.writeFloatLE(v,16+k*4));input.writeFloatLE(c.time.min,32);input.writeFloatLE(c.time.max,36);
          const scalar=ref('explicit-scalar.bin'),values=Array.from({length:5},(_,k)=>scalar.readFloatLE(index*96+k*4));assert.ok(values.every(v=>v< -1000));await save('known-inside.json',{index,origin:c.origin,direction:c.direction,time:c.time,values});
        }
        await save('initial-input-'+sample+'.bin',input);await save('initial-control-'+sample+'.bin',initial);
        device.queue.writeBuffer(cases[0],0,input);device.queue.writeBuffer(rs,0,states);device.queue.writeBuffer(controls[0],0,initial);device.queue.writeBuffer(controls[1],0,Buffer.alloc(32));device.queue.writeBuffer(policy,0,params);
        const encoder=device.createCommandEncoder();encoder.clearBuffer(log);
        if(variant==='stale-work'){encoder.copyBufferToBuffer(work,0,identityReadback,0,rays.length*96);encoder.copyBufferToBuffer(tags,0,identityReadback,rays.length*96,rays.length*96);}
        for(let round=0;round<sampleRounds;round++){
          const i=round%2;for(const[key,role]of variant==='stale-work'?[]:[['radial',0],['point',0],['parent',0],['point',1],['compose',0]]){
            const pass=encoder.beginComputePass(round===0&&key==='radial'?{timestampWrites:{querySet:query,beginningOfPassWriteIndex:0}}:{});pass.setPipeline(pipelines[key]);pass.setBindGroup(0,g0);pass.setBindGroup(1,stageGroups[i][role]);pass.dispatchWorkgroupsIndirect(controls[i],16);pass.end();
          }
          const cg=(variant==='capacity'?limitedGroups:controllerGroups)[i];
          if(parallel){const init=encoder.beginComputePass(variant==='stale-work'&&round===0?{timestampWrites:{querySet:query,beginningOfPassWriteIndex:0}}:{});init.setPipeline(controllerInit);init.setBindGroup(0,cg);init.dispatchWorkgroups(1);init.end();}
          const pass=encoder.beginComputePass(!parallel&&round===sampleRounds-1?{timestampWrites:{querySet:query,endOfPassWriteIndex:1}}:{});pass.setPipeline(controller);pass.setBindGroup(0,cg);if(parallel)pass.dispatchWorkgroupsIndirect(controls[i],16);else pass.dispatchWorkgroups(1);pass.end();
          if(parallel){const finish=encoder.beginComputePass(round===sampleRounds-1?{timestampWrites:{querySet:query,endOfPassWriteIndex:1}}:{});finish.setPipeline(controllerFinalize);finish.setBindGroup(0,cg);finish.dispatchWorkgroups(1);finish.end();}
          encoder.copyBufferToBuffer(controls[1-i],0,log,round*32,32);
        }
        encoder.copyBufferToBuffer(controls[0],0,log,logBytes,32);encoder.copyBufferToBuffer(controls[1],0,log,logBytes+32,32);encoder.copyBufferToBuffer(rs,0,log,logBytes+64,rays.length*16);encoder.copyBufferToBuffer(log,0,readback,0,resultBytes);encoder.resolveQuerySet(query,0,2,qb,0);encoder.copyBufferToBuffer(qb,0,qr,0,16);device.queue.submit([encoder.finish()]);
        await readback.mapAsync(GPUMapMode.READ);const actual=Buffer.from(readback.getMappedRange().slice(0));readback.unmap();await save('actual-'+sample+'.bin',actual);
        const counts=[];let fault=false;for(let r=0;r<sampleRounds;r++){assert.equal(actual.readUInt32LE(r*32+4),epoch);const f=actual.readUInt32LE(r*32+8);assert.equal(f,variant==='epoch'?1:0);fault||=f!==0;const count=actual.readUInt32LE(r*32);assert.ok(count<=(variant==='capacity'?512:capacity));assert.deepEqual([16,20,24].map(k=>actual.readUInt32LE(r*32+k)),[Math.ceil(count/64),1,1]);counts.push(count);}
        const pending=counts.at(-1)>0;let queries=0,clear=0,unknown=0;for(let r=0;r<rays.length;r++){const at=logBytes+64+r*16,used=actual.readUInt32LE(at),leaves=actual.readUInt32LE(at+4),failed=actual.readUInt32LE(at+8);assert.equal(actual.readUInt32LE(at+12),epoch);assert.ok(used>=1&&used<=128);queries+=used;if(!failed&&leaves>0&&!pending&&!fault){clear++;assert.equal(used,2*leaves-1);}else unknown++;}
        assert.equal(queries,rays.length+counts.reduce((a,b)=>a+b,0));
        if(variant==='normal'||variant==='changed-input'){assert.equal(pending,false);assert.equal(unknown,0);assert.equal(clear,273);}
        else assert.ok(unknown>0&&clear<273);
        if(variant==='inside'){assert.equal(clear,272);assert.equal(unknown,1);assert.equal(actual.readUInt32LE(logBytes+64+8),1);}
        if(variant==='stale-work'){assert.equal(clear,0);assert.equal(unknown,273);assert.equal(queries,273);}
        if(variant==='stale-work'){
          await identityReadback.mapAsync(GPUMapMode.READ);const saved=Buffer.from(identityReadback.getMappedRange().slice(0));identityReadback.unmap();const size=rays.length*96,oldWork=saved.subarray(0,size),oldTags=saved.subarray(size);await save('stale-source-work.bin',oldWork);await save('stale-source-tags.bin',oldTags);
          let positiveRows=0,mismatchingIdentities=0;for(let i=0;i<rays.length;i++){const at=i*96;if(oldWork.readUInt32LE(at+64)>0&&oldWork.readFloatLE(at)>0)positiveRows++;if(!oldTags.subarray(at,at+96).equals(input.subarray(at,at+96)))mismatchingIdentities++;}
          assert.ok(positiveRows>0);assert.equal(mismatchingIdentities,rays.length);report.staleWorkWitness={positiveRows,mismatchingIdentities};
        }
        if(variant==='changed-input')assert.notEqual(queries,report.samples[0].queries);
        await qr.mapAsync(GPUMapMode.READ);const ticks=Buffer.from(qr.getMappedRange().slice(0));qr.unmap();await save('ticks-'+sample+'.bin',ticks);assert.ok(ticks.readBigUInt64LE(8)>=ticks.readBigUInt64LE(0));report.samples.push({variant,rounds:sampleRounds,epoch,counts,queries,evaluatedQueries:variant==='stale-work'?0:rays.length+counts.slice(0,-1).reduce((a,b)=>a+b,0),pending,fault,clear,unknown,gpuMs:Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6});
      }
      const validation=await device.popErrorScope();scope=false;assert.equal(validation,null);assert.deepEqual(report.errors,[]);report.parallel=parallel;report.workIdentity=workIdentity;report.passed=true;
    }finally{if(scope)report.validationError=(await device.popErrorScope())?.message??null;for(const r of owned.reverse())r.destroy();report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const[dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
if(child==='child')await run(resolve(dawn),resolve(out));else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]},owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),'child'],{deadlineMs:180000,onOutput:(k,b)=>logs[k].push(b)});for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}

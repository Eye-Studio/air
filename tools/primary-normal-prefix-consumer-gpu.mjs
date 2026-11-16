import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {primaryNormalPrefixGpuFixture} from './primary-normal-prefix-gpu.mjs';
import {createPrimaryNormalPrefixConsumerSources} from './primary-normal-prefix-consumer-source.mjs';
import {reliefSplitEntries} from './relief-split-source.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {summarizeNormalPrefixConsumerCost} from './helpers/normal-prefix-consumer-summary.mjs';

const COUNT=19,BYTES=112;
const sha=b=>createHash('sha256').update(b).digest('hex');
export function summarizePrefixConsumerState(bytes){
  assert.equal(bytes.length,COUNT*BYTES);
  const counts={pending:0,hit:0,miss:0,invalid:0,admitted:0};
  for(let i=0;i<COUNT;i++){
    const at=i*BYTES,status=bytes.readUInt32LE(at+80);assert.ok(status<=3);
    counts[['pending','hit','miss','invalid'][status]]++;
    const admitted=bytes.readUInt32LE(at+96);assert.ok(admitted<=1);counts.admitted+=admitted;
    for(let j=0;j<20;j++)assert.ok(Number.isFinite(bytes.readFloatLE(at+j*4)));
    assert.equal(bytes.readUInt32LE(at+88),7);assert.equal(bytes.readUInt32LE(at+92),11);
    const root=bytes.readFloatLE(at+72);
    assert.equal(root>=0,status===1,'Pending and completed miss are distinct states');
  }
  assert.equal(counts.invalid,0);return counts;
}
export function comparePrefixConsumerRoots(baseline,candidate){
  assert.equal(baseline.length,COUNT*BYTES);assert.equal(candidate.length,baseline.length);
  let rootBitDifferences=0,statusDifferences=0,maxRootDelta=0;
  for(let i=0;i<COUNT;i++){
    const at=i*BYTES;
    if(baseline.readUInt32LE(at+72)!==candidate.readUInt32LE(at+72))rootBitDifferences++;
    if(baseline.readUInt32LE(at+80)!==candidate.readUInt32LE(at+80))statusDifferences++;
    maxRootDelta=Math.max(maxRootDelta,Math.abs(baseline.readFloatLE(at+72)-candidate.readFloatLE(at+72)));
  }
  return {rootBitDifferences,statusDifferences,maxRootDelta};
}

async function run(dawn,out){
  await mkdir(out);
  const report={passed:false,consumerQAOnly:true,fieldAccepted:false,clearanceCertified:false,
    qualityAccepted:false,fpsAccepted:false,activation:false,errors:[],records:[],controls:[],resourcesDestroyed:0,
    protocol:{warmPerRole:12,measuredPerRole:28,order:'alternating',candidatePasses:7,baselinePasses:1},
    scope:'Isolated 19-ray QA consumer; original bounded seed budget, pending is not physical miss; GPU timestamps cover all seven candidate passes, not game FPS'};
  const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||ArrayBuffer.isView(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  const progress=(phase,label)=>writeFile(join(out,'progress.json'),JSON.stringify({phase,label}));
  try{
    await progress('fixture','authenticated');const data=await primaryNormalPrefixGpuFixture();
    const h=await loadRayTransport('direct');
    const consumer=createPrimaryNormalPrefixConsumerSources(data.original,h.window.EngineWgslModuleSelector,{bases:data.fixture.bases});
    const sources={...data.sources,...consumer};
    const pixels=new Uint32Array(COUNT*4);data.contexts.forEach((c,i)=>pixels.set([...c.pixel,0,0],i*4));
    for(const [name,value]of Object.entries({'original.wgsl':data.original,'field.bin':data.field,'uniform.bin':data.uniform,
      'hierarchy.bin':data.fixture.packet,'pixels.bin':pixels,'contexts.json':data.contexts,'cpu.json':data.cpu}))await save(name,value);
    for(const [name,source]of Object.entries(sources))await save(name+'.wgsl',source);
    report.sourceArchives=data.sourceArchives;
    report.inputs=Object.fromEntries(Object.entries({field:data.field,uniform:data.uniform,hierarchy:data.fixture.packet}).map(([k,v])=>[k,{bytes:v.length,sha256:sha(v)}]));
    report.ownership='Private physical field and camera uploads made once; no host updates before fence/dispose. Tags are supplementary, not a general ownership proof.';
    report.policies={canonicalGraph:true,tightSmoothstep:true,portableAngles:false,finiteParentLongitude:false,opaqueActorElision:false};
    const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
    await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
      await progress('adapter','timestamp-required');const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});
      assert.ok(adapter&&!adapter.info.isFallbackAdapter&&adapter.features.has('timestamp-query'),'Nonfallback timestamp-query adapter required');
      report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
      await progress('device','request');const device=await adapter.requestDevice({requiredFeatures:['timestamp-query']});
      const owned=[],own=r=>(owned.push(r),r);let closing=false,scoped=true;
      const lost=device.lost.then(info=>{if(!closing)report.errors.push(info.message);});
      device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
      try{
        const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST;
        const buffer=(value,usage=storage)=>{
          const size=typeof value==='number'?value:value.byteLength;assert.ok(size<=device.limits.maxStorageBufferBindingSize);
          const b=own(device.createBuffer({size,usage}));if(typeof value!=='number')device.queue.writeBuffer(b,0,value);return b;
        };
        const ub=buffer(data.uniform,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),field=buffer(data.field),hierarchy=buffer(data.fixture.packet);
        const pixelBuffer=buffer(pixels),cases=buffer(COUNT*96),work=buffer(COUNT*96),tickets=buffer(COUNT*16),output=buffer(COUNT*BYTES);
        const uniform=value=>buffer(new Uint32Array(value),GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST);
        const role0=uniform([0,0,0,0]),role1=uniform([1,0,0,0]);
        const controls=[0,1,2,3].map(mode=>uniform([7,11,COUNT,mode]));
        const entry=(binding,type,minBindingSize)=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type,minBindingSize}});
        const b0=device.createBindGroupLayout({entries:[entry(0,'uniform',496),entry(18,'read-only-storage',64)]});
        const b1=read=>device.createBindGroupLayout({entries:[entry(0,'read-only-storage',64),entry(1,read?'read-only-storage':'storage',96),entry(2,'storage',96),entry(3,'uniform',16)]});
        const boundsLayout=b1(true),consumerLayout=b1(false);
        const b2=device.createBindGroupLayout({entries:[entry(0,'read-only-storage',16),entry(1,'storage',16),entry(2,'storage',112),entry(3,'uniform',16)]});
        const group=(layout,pairs)=>device.createBindGroup({layout,entries:pairs.map(([binding,b])=>({binding,resource:{buffer:b}}))});
        const g0=group(b0,[[0,ub],[18,field]]);
        const g1=(layout,role)=>group(layout,[[0,hierarchy],[1,cases],[2,work],[3,role]]);
        const actor=g1(boundsLayout,role0),camera=g1(boundsLayout,role1),ownGroup=g1(consumerLayout,role0);
        const extras=controls.map(control=>group(b2,[[0,pixelBuffer],[1,tickets],[2,output],[3,control]]));
        const pipelines={},layouts={bounds:device.createPipelineLayout({bindGroupLayouts:[b0,boundsLayout,b2]}),
          consumer:device.createPipelineLayout({bindGroupLayouts:[b0,consumerLayout,b2]})};report.pipelines={};
        for(const [name,code]of Object.entries(sources)){
          await progress('module',name);const start=performance.now(),module=device.createShaderModule({code});
          await progress('validation',name);const info=await module.getCompilationInfo();
          await save(name+'-diagnostics.json',info.messages.map(m=>({type:m.type,message:m.message})));
          assert.ok(!info.messages.some(m=>m.type==='error'));
          const entryPoint=reliefSplitEntries[name]??{gather:'prefixGatherMain',root:'prefixRootMain',reference:'prefixOriginalMain'}[name];
          await progress('pipeline',name);pipelines[name]=await device.createComputePipelineAsync({layout:layouts[reliefSplitEntries[name]?'bounds':'consumer'],compute:{module,entryPoint}});
          report.pipelines[name]={prepareMs:performance.now()-start,sourceBytes:Buffer.byteLength(code)};
        }
        const read=buffer(COUNT*BYTES,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
        const query=own(device.createQuerySet({type:'timestamp',count:2}));
        const resolveBuffer=buffer(256,GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC);
        const tickRead=buffer(16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
        const stages=[['gather',ownGroup],['radial',actor],['point',actor],['parent',actor],['point',camera],['compose',actor],['root',ownGroup]];
        async function map(b,size){await b.mapAsync(GPUMapMode.READ);try{return Buffer.from(b.getMappedRange(0,size).slice(0));}finally{b.unmap();}}
        async function capture(schedule,mode,timed=false){
          const encoder=device.createCommandEncoder();
          for(let i=0;i<schedule.length;i++){
            const [name,g]=schedule[i];
            const descriptor=timed?{timestampWrites:{querySet:query,...(i===0?{beginningOfPassWriteIndex:0}:{}),...(i===schedule.length-1?{endOfPassWriteIndex:1}:{})}}:{};
            // Middle passes need no timestamp descriptor; both bookends span all seven passes.
            const pass=encoder.beginComputePass(timed&&(i===0||i===schedule.length-1)?descriptor:{});
            pass.setPipeline(pipelines[name]);pass.setBindGroup(0,g0);pass.setBindGroup(1,g);pass.setBindGroup(2,extras[mode]);pass.dispatchWorkgroups(1);pass.end();
          }
          encoder.copyBufferToBuffer(output,0,read,0,output.size);
          if(timed){encoder.resolveQuerySet(query,0,2,resolveBuffer,0);encoder.copyBufferToBuffer(resolveBuffer,0,tickRead,0,16);}
          device.queue.submit([encoder.finish()]);const bytes=await map(read,output.size);
          const ticks=timed?await map(tickRead,16):null;
          const gpuMs=ticks?Number(ticks.readBigUInt64LE(8)-ticks.readBigUInt64LE(0))/1e6:null;
          if(timed)assert.ok(Number.isFinite(gpuMs)&&gpuMs>0);
          return {bytes,ticks,gpuMs};
        }
        async function snapshot(name,b){
          const rb=buffer(b.size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ),encoder=device.createCommandEncoder();
          encoder.copyBufferToBuffer(b,0,rb,0,b.size);device.queue.submit([encoder.finish()]);const bytes=await map(rb,b.size);await save(name,bytes);return bytes;
        }
        await progress('dispatch','untimed-original');const original=(await capture([['reference',ownGroup]],0)).bytes;await save('original-root.bin',original);
        const baseline=(await capture([['root',ownGroup]],0)).bytes;await save('baseline-initial.bin',baseline);
        report.baseline=summarizePrefixConsumerState(baseline);
        for(let i=0;i<COUNT;i++)assert.equal(baseline.readUInt32LE(i*BYTES+72),original.readUInt32LE(i*BYTES+72),'Baseline seed cursor result must match original scalar root');
        const candidate=(await capture(stages,1)).bytes;await save('candidate-initial.bin',candidate);
        report.candidate=summarizePrefixConsumerState(candidate);assert.ok(report.candidate.admitted>0,'Actual GPU prefix admission witness required');
        report.rootComparison=comparePrefixConsumerRoots(baseline,candidate);
        await snapshot('cases.bin',cases);await snapshot('tickets.bin',tickets);const positiveWork=await snapshot('work.bin',work);
        // Poison/reset is ONLY for untimed negative controls, never benchmark initialization.
        const poison=b=>device.queue.writeBuffer(b,0,new Uint32Array(b.size/4).fill(0x7fc01234));
        for(const name of ['missing-camera','missing-gather','stale-source','stale-view','force-unknown']){
          let schedule=stages,mode=1;
          if(name!=='force-unknown'){poison(cases);poison(tickets);poison(work);}
          if(name==='missing-camera')schedule=stages.filter((_,i)=>i!==4);
          if(name==='missing-gather'){poison(cases);poison(tickets);poison(work);schedule=stages.slice(1);}
          if(name==='stale-source')mode=2;if(name==='stale-view')mode=3;
          if(name==='force-unknown'){
            const fresh=(await capture(stages,1)).bytes;
            assert.ok(summarizePrefixConsumerState(fresh).admitted>0,'Force-UNKNOWN starts from valid current tickets and admitting bounds');
            const forced=Buffer.from(positiveWork);for(let i=0;i<COUNT;i++)forced.writeUInt32LE(0,i*96+64);
            device.queue.writeBuffer(work,0,forced);schedule=[['root',ownGroup]];
          }
          await progress('control',name);const result=(await capture(schedule,mode)).bytes;await save('control-'+name+'.bin',result);
          const checked=summarizePrefixConsumerState(result);assert.equal(checked.admitted,0);
          for(let i=0;i<COUNT;i++)assert.deepEqual(result.subarray(i*BYTES,i*BYTES+96),baseline.subarray(i*BYTES,i*BYTES+96),'Fallback must preserve full numeric root state');
          report.controls.push({name,...checked});
        }
        // Gather writes all cases/tickets; radial writes all work; root writes all results.
        // No CPU poison/clear/upload is needed or performed between timed batches.
        for(let sample=-12;sample<28;sample++)for(const name of sample%2===0?['baseline','candidate']:['candidate','baseline']){
          await progress('benchmark',name+'-'+sample);
          const result=await capture(name==='candidate'?stages:[['root',ownGroup]],name==='candidate'?1:0,true);
          assert.deepEqual(result.bytes,name==='candidate'?candidate:baseline,'Immutable repeated execution state');
          await save(name+'-'+sample+'.bin',result.bytes);await save(name+'-'+sample+'-ticks.bin',result.ticks);
          report.records.push({name,sample,gpuMs:result.gpuMs,...summarizePrefixConsumerState(result.bytes)});
          await writeFile(join(out,'records.json'),JSON.stringify(report.records,null,2));
        }
        assert.equal(report.records.length,80);
        report.cost=summarizeNormalPrefixConsumerCost(report.records);
        await progress('validation','final');const error=await device.popErrorScope();scoped=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);
      }finally{
        try{if(scoped){await progress('validation','failure');report.validationError=(await device.popErrorScope())?.message??null;}}
        finally{try{await device.queue.onSubmittedWorkDone();}finally{for(const resource of owned.reverse())resource.destroy();report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;}}
      }
    });
    assert.deepEqual(report.errors,[]);report.passed=true;
  }catch(error){report.failure=String(error?.stack??error);throw error;}
  finally{await save('report.json',report);}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
  if(child==='child')await run(resolve(dawn),resolve(out));
  else{
    await mkdir(resolve(out));const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),'child'],
      {deadlineMs:300000,onOutput:(name,bytes)=>logs[name].push(bytes)});
    for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
    await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}

import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import vm from 'node:vm';
import {createHash} from 'node:crypto';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {CONFORMING_ROOT_WITNESS_ABI as ABI,loadConformingDepthRootWitnessFixture,createConformingDepthRootWitnessPrograms,
  verifyConformingRootScalarControl,verifyConformingRootSeedControl} from './helpers/conforming-depth-root-witness.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export async function conformingDepthRootWitnessFixture(){
  const data=loadConformingDepthRootWitnessFixture(),h=await loadRayTransport('direct');
  vm.runInNewContext(await readFile(new URL('../rhi/webgpu-pro-pipelines.js',import.meta.url),'utf8'),{window:h.window});
  const selector=h.window.EngineWgslModuleSelector,contracts=h.window.EngineWebGPUProPipelines.getProResourceContracts();
  const programs=createConformingDepthRootWitnessPrograms(data.source,selector,contracts);
  return {...data,programs};
}

async function run(dawn,destination){
  const out=resolve(destination);await mkdir(out);
  const report={passed:false,errors:[],cleanupErrors:[],executed:[],firstRootCertified:false,qualityAccepted:false,
    performanceAccepted:false,runtimeActivated:false,cpuSourceQueries:0,restorationRuns:0,preparationRuns:0,
    scope:'Eight archived pixels only. Original ordered bounded root, no mesh-start, Newton, tolerance shift, continuation tails or performance benchmark.'};
  const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||ArrayBuffer.isView(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  const progress=(phase,label)=>writeFile(join(out,'progress.json'),JSON.stringify({phase,label}));
  let failure=null;
  try{
    await progress('fixture','pinned-depth-and-eight-witnesses');const data=await conformingDepthRootWitnessFixture();
    report.inputs=data.provenance;report.records=data.records;report.abi=ABI;
    report.ownership='Private immutable packet/uniform/pixel uploads once; no RHI or frontend acquisition.';
    report.fieldProbeScope='Original globalReliefField evaluated independently at recorded nonnegative depths on GPU-reconstructed rays; not the root loop internal arithmetic context or first-root proof.';
    for(const [name,value]of Object.entries({'original.wgsl':data.source,'uniform.bin':data.uniform,'field.bin':data.field,
      'inputs.bin':data.inputs,'field-witness-receipt.json':data.receiptBytes}))await save(name,value);
    for(const [kind,p]of Object.entries(data.programs)){await save(kind+'.wgsl',p.code);await save(kind+'-layout.json',p.bindGroups);}
    for(const path of ['tools/conforming-depth-root-witness-gpu.mjs','tools/helpers/conforming-depth-root-witness.mjs',
      'shaders/webgpu/relief-root-continuation.mjs','shaders/webgpu/body-query-stage.mjs'])
      await save('source-'+path.replaceAll('/','__'),await readFile(new URL('../'+path,import.meta.url)));
    const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
    await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
      await progress('adapter','nonfallback');const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});
      assert.ok(adapter&&!adapter.info.isFallbackAdapter);report.adapter=Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,adapter.info[k]]));
      await progress('device','request');const device=await adapter.requestDevice(),owned=[];
      let closing=false,scoped=false,primary=null;
      device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
      device.lost.then(info=>{if(!closing||info.reason!=='destroyed')report.errors.push(info.message);});
      const own=b=>(owned.push(b),b);
      try{
        device.pushErrorScope('validation');scoped=true;
        const storage=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
        const buffer=(value,usage)=>{
          const size=typeof value==='number'?value:value.byteLength;assert.ok(size<=device.limits.maxBufferSize);
          const b=own(device.createBuffer({size,usage}));if(typeof value!=='number')device.queue.writeBuffer(b,0,value);return b;
        };
        const uniform=buffer(data.uniform,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),field=buffer(data.field,storage),inputs=buffer(data.inputs,storage);
        const output=buffer(ABI.count*ABI.resultBytes,storage),read=buffer(ABI.count*ABI.resultBytes,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST);
        const resources=new Map([['0:0',uniform],['0:18',field],['3:0',inputs],['3:1',output]]);
        const outputs={};
        // Seed compilation/execution is deliberately behind the scalar bit gate.
        for(const kind of ['scalar','seed','field']){
          const p=data.programs[kind];await progress('module',kind);const module=device.createShaderModule({label:'root-witness-'+kind,code:p.code});
          await progress('module-validation',kind);const info=await module.getCompilationInfo();
          await save(kind+'-compilation.json',info.messages.map(m=>({type:m.type,message:m.message})));
          assert.ok(!info.messages.some(m=>m.type==='error'),'WGSL compilation '+kind);
          const layouts=p.bindGroups.map(d=>device.createBindGroupLayout(d));
          const groups=p.bindGroups.map((d,g)=>device.createBindGroup({layout:layouts[g],entries:d.entries.map(e=>{
            const b=resources.get(g+':'+e.binding);assert.ok(b,'Captured resources only');return {binding:e.binding,resource:{buffer:b}};
          })}));
          await progress('pipeline',kind);const pipeline=await device.createComputePipelineAsync({label:'root-witness-'+kind,
            layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint:p.entryPoint}});
          device.queue.writeBuffer(output,0,new Uint32Array(ABI.count*ABI.resultBytes/4).fill(0x7fc01234));
          await progress('dispatch',kind);const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass({label:'root-witness-'+kind});
          pass.setPipeline(pipeline);groups.forEach((group,i)=>pass.setBindGroup(i,group));pass.dispatchWorkgroups(1,1,1);pass.end();
          encoder.copyBufferToBuffer(output,0,read,0,ABI.count*ABI.resultBytes);device.queue.submit([encoder.finish()]);
          await progress('readback',kind);await read.mapAsync(GPUMapMode.READ);
          let bytes;try{bytes=Buffer.from(new Uint8Array(read.getMappedRange()));}finally{read.unmap();}
          outputs[kind]=bytes;report.executed.push(kind);await save('output-'+kind+'.bin',bytes);
          if(kind==='scalar')report.scalarControl=verifyConformingRootScalarControl(data.inputs,bytes);
          if(kind==='seed')report.seedControl=verifyConformingRootSeedControl(outputs.scalar,bytes);
          if(kind==='field'){
            report.fieldWitnesses=[];
            for(let i=0;i<8;i++){
              const at=i*144;assert.ok(bytes.subarray(at,at+32).equals(outputs.scalar.subarray(at,at+32)),'Field witnesses require identical GPU ray bits');
              const values=[0,1,2,3].map(k=>bytes.readFloatLE(at+32+k*4));assert.ok(values.every(Number.isFinite));
              assert.equal(bytes.readUInt32LE(at+32),data.inputs.readUInt32LE(i*16+8));assert.equal(bytes.readUInt32LE(at+40),data.inputs.readUInt32LE(i*16+12));
              const canonicalSampled=bytes.readUInt32LE(at+128),candidateSampled=bytes.readUInt32LE(at+132);
              assert.equal(canonicalSampled,Number(values[0]>=0));assert.equal(candidateSampled,Number(values[2]>=0));
              report.fieldWitnesses.push({...data.records[i],canonicalField:canonicalSampled?values[1]:null,candidateField:candidateSampled?values[3]:null,
                canonicalSampled:!!canonicalSampled,candidateSampled:!!candidateSampled,
                canonicalHitTolerance:values[0]>=0?Math.max(Math.fround(.05),Math.fround(Math.abs(values[0])*Math.fround(1e-6))):null});
            }
          }
          report[kind+'SHA256']=sha(bytes);
        }
        report.rootInvocations=16;report.maxOrderedStepsPerRoot=1024;report.independentFieldEntryEvaluations=12;
      }catch(error){primary=error;}
      finally{
        // Fence before destroying owned buffers even on a failed validation/readback.
        try{await progress('cleanup','fence');await device.queue.onSubmittedWorkDone();report.fenced=true;}catch(error){report.cleanupErrors.push(String(error));}
        if(scoped)try{const error=await device.popErrorScope();scoped=false;if(error)report.errors.push(error.message);}catch(error){report.cleanupErrors.push(String(error));}
        report.buffersDestroyed=0;
        for(const b of owned.reverse()){
          try{if(b.mapState==='mapped')b.unmap();b.destroy();report.buffersDestroyed++;}catch(error){report.cleanupErrors.push(String(error));}
        }
        closing=true;try{device.destroy();}catch(error){report.cleanupErrors.push(String(error));}
      }
      if(primary)throw primary;assert.deepEqual(report.errors,[]);assert.deepEqual(report.cleanupErrors,[]);
    });
    report.passed=true;
  }catch(error){failure=error;report.failure=String(error?.stack??error);}
  finally{await save('report.json',report);}
  if(failure)throw failure;
  console.log(JSON.stringify({passed:true,scalarControl:report.scalarControl,seedControl:report.seedControl,
    firstRootCertified:false,qualityAccepted:false,performanceAccepted:false}));
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [dawn,destination,child]=process.argv.slice(2);assert.ok(dawn&&destination,'Dawn module and NEW output directory required');
  if(child==='child')await run(dawn,destination);
  else{
    const out=resolve(destination);await mkdir(out);const logs={stdout:[],stderr:[]};
    const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(out,'probe'),'child'],
      {deadlineMs:ABI.deadlineMs,onOutput(name,b){logs[name].push(b);}});
    for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
    await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}

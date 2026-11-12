import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {reliefFieldGpuFixture,reliefFieldGpuShader,checkReliefFieldGpu} from './relief-field-gpu-probe.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';
import {canonicalReliefFieldShader,checkCanonicalReliefField} from './canonical-relief-field-source.mjs';
import {reliefActorDiagnosticShader,checkActorDiagnostic} from './relief-actor-diagnostic-source.mjs';
import {reliefCoordinateDiagnosticShader,checkCoordinateDiagnostic} from './relief-coordinate-diagnostic-source.mjs';
async function run(dawn,out){
  assert.ok(process.env.AIR_RELIEF_ENVELOPE_COVER===undefined||['0','1'].includes(process.env.AIR_RELIEF_ENVELOPE_COVER));
  const envelopeCover=process.env.AIR_RELIEF_ENVELOPE_COVER==='1';
  assert.ok(process.env.AIR_RELIEF_CANONICAL_GRAPH===undefined||['0','1'].includes(process.env.AIR_RELIEF_CANONICAL_GRAPH));
  const canonicalGraph=process.env.AIR_RELIEF_CANONICAL_GRAPH==='1';
  const portableAngles=process.env.AIR_RELIEF_PORTABLE_ANGLES==='1';
  assert.ok(!portableAngles||canonicalGraph,'Portable angles require full-mix backend');
  const actorDiagnostic=process.env.AIR_RELIEF_ACTOR_DIAGNOSTIC==='1';
  const coordinateDiagnostic=process.env.AIR_RELIEF_COORDINATE_DIAGNOSTIC==='1';
  assert.ok(!portableAngles||!actorDiagnostic,'Portable source policy is not an original-coordinate diagnostic');
  const latitudeInputs=process.env.AIR_RELIEF_LATITUDE_INPUTS==='1';
  assert.ok(!latitudeInputs||coordinateDiagnostic,'Latitude operands require coordinate diagnostic admission');
  assert.ok(!coordinateDiagnostic||actorDiagnostic,'Coordinate diagnostic requires actor diagnostic admission');
  assert.ok(!actorDiagnostic||(canonicalGraph&&envelopeCover),'Actor diagnostic requires canonical cover backend');
  await mkdir(out);const save=(n,v)=>writeFile(join(out,n),typeof v==='string'||ArrayBuffer.isView(v)?v:JSON.stringify(v,null,2),{flag:'wx'}),sha=b=>createHash('sha256').update(b).digest('hex');
  const e=loadRocketEvidence(new URL('../docs/evidence/composed-relief-controls-20261111/',import.meta.url),[]),p=loadRocketEvidence(new URL('../docs/evidence/atmosphere-query-samples-complete-20261111/',import.meta.url),[]);
  const old=n=>e.blob(e.archive.cases.composed.files['probe/'+n]),parent=n=>p.blob(p.archive.cases.attribution.files['probe/'+n]);
  const field=parent('global-relief.bin'),uniform=parent('query-uniforms-sun-0-horizon.bin'),original=old('contexts.json'),canonical=parent('budget-candidate-atmosphere.wgsl').toString();
  const fixture=reliefFieldGpuFixture(field,JSON.parse(original)),selector=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  if(actorDiagnostic){const rays=loadRocketEvidence(new URL('../docs/evidence/relief-canonical-rays-20261112/',import.meta.url),[]);fixture.input=rays.blob(rays.archive.cases.split.files['probe/adaptive-input-0.bin']);fixture.rows=JSON.parse(rays.blob(rays.archive.cases.split.files['probe/adaptive-ticket-0.json']));assert.equal(fixture.rows.length,273);}
  const code=coordinateDiagnostic?reliefCoordinateDiagnosticShader(canonical,selector,{latitudeInputs}):actorDiagnostic?reliefActorDiagnosticShader(canonical,selector):(canonicalGraph?canonicalReliefFieldShader:reliefFieldGpuShader)(canonical,selector,{envelopeCover,portableAngles});
  const report={passed:false,errors:[],resourcesDestroyed:0,canonicalSha256:sha(canonical),fieldSha256:sha(field),uniformSha256:sha(uniform),originalContextsSha256:sha(original),packetSha256:sha(fixture.packet),scope:'GPU complete field-bound arithmetic with explicit finite-angle/opaque-elision graph and sampled scalar/component enclosure only; no continuous ray proof, RHI/image/FPS/runtime acceptance'};
  if(envelopeCover)report.envelopeCover=true;
  if(canonicalGraph){report.canonicalGraph=true;report.scope='OFF canonical scalar graph enclosure sample check; no continuous-ray, RHI, image, FPS or platform acceptance';await save('canonical-bridge-source.mjs',await readFile(new URL('./canonical-relief-field-source.mjs',import.meta.url),'utf8'));}
  if(actorDiagnostic){report.actorDiagnostic=true;report.scope='OFF intermediate actor-bound diagnostic; output is NOT a field result or visibility';await save('actor-diagnostic-source.mjs',await readFile(new URL('./relief-actor-diagnostic-source.mjs',import.meta.url),'utf8'));}
  if(coordinateDiagnostic){report.coordinateDiagnostic=true;await save('coordinate-diagnostic-source.mjs',await readFile(new URL('./relief-coordinate-diagnostic-source.mjs',import.meta.url),'utf8'));}
  if(latitudeInputs)report.latitudeInputs=true;
  if(portableAngles){report.portableAngles=true;report.scope='OFF explicitly changed portable small-angle source with original full parent/camera mix; sample check only, not image/FPS/runtime acceptance';}
  for(const[n,v]of Object.entries({'shader.wgsl':code,'contexts.json':fixture.rows,'input.bin':fixture.input,'uniform.bin':uniform,'bases.json':fixture.bases}))await save(n,v);
  const sources={};for(const path of ['shaders/webgpu/height-polynomial-bounds.mjs','shaders/webgpu/relief-field-bounds.mjs','tools/relief-field-gpu-probe.mjs','tools/relief-field-gpu.mjs'])sources[path]=(await readFile(new URL('../'+path,import.meta.url))).toString();await save('sources.json',sources);
  if(envelopeCover)await save('cover-sources.json',Object.fromEntries(await Promise.all(['shaders/webgpu/height-envelope-cover.mjs','shaders/webgpu/height-envelope-query.mjs','shaders/webgpu/parent-grid-bounds.mjs','shaders/webgpu/point-grid-bounds.mjs'].map(async path=>[path,(await readFile(new URL('../'+path,import.meta.url))).toString()]))));
  const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
  await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
    const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
    if(envelopeCover)assert.ok(adapter.features.has('timestamp-query'));
    const device=await adapter.requestDevice(envelopeCover?{requiredFeatures:['timestamp-query']}:{}),owned=[],own=r=>(owned.push(r),r);let closing=false,scope=true;
    const lost=device.lost.then(i=>{if(!closing)report.errors.push(i.message);});device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
    try{
      const start=performance.now(),module=device.createShaderModule({code}),messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message}));await save('diagnostics.json',messages);assert.ok(!messages.some(m=>m.type==='error'));
      const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'qaReliefFieldMain'}});report.prepareMs=performance.now()-start;
      const upload=(b,usage=GPUBufferUsage.STORAGE)=>{const r=own(device.createBuffer({size:b.length,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(r,0,b);return r;};
      const ub=upload(uniform,GPUBufferUsage.UNIFORM),fb=upload(field),hb=upload(fixture.packet),ib=upload(fixture.input),size=fixture.rows.length*240;
      const output=own(device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(output,0,new Uint32Array(size/4).fill(0x7fc00000));
      const rb=own(device.createBuffer({size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      const group=(i,entries)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(i),entries:entries.map(([binding,buffer])=>({binding,resource:{buffer}}))});
      let timestamps,timing,timingRead;
      if(envelopeCover){
        timestamps=own(device.createQuerySet({type:'timestamp',count:2}));
        timing=own(device.createBuffer({size:16,usage:GPUBufferUsage.QUERY_RESOLVE|GPUBufferUsage.COPY_SRC}));
        timingRead=own(device.createBuffer({size:16,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
      }
      const g0=group(0,actorDiagnostic?[[18,fb]]:[[0,ub],[18,fb]]),g1=group(1,[[0,hb],[1,ib],[2,output]]),encoder=device.createCommandEncoder(),pass=encoder.beginComputePass(envelopeCover?{timestampWrites:{querySet:timestamps,beginningOfPassWriteIndex:0,endOfPassWriteIndex:1}}:{});
      pass.setPipeline(pipeline);pass.setBindGroup(0,g0);pass.setBindGroup(1,g1);pass.dispatchWorkgroups(Math.ceil(fixture.rows.length/64));pass.end();encoder.copyBufferToBuffer(output,0,rb,0,size);
      if(envelopeCover){encoder.resolveQuerySet(timestamps,0,2,timing,0);encoder.copyBufferToBuffer(timing,0,timingRead,0,16);}
      device.queue.submit([encoder.finish()]);
      await rb.mapAsync(GPUMapMode.READ);const actual=Buffer.from(rb.getMappedRange().slice(0));rb.unmap();await save('actual.bin',actual);report.result=coordinateDiagnostic?checkCoordinateDiagnostic(actual,fixture.rows.length,{latitudeInputs}):actorDiagnostic?checkActorDiagnostic(actual,fixture.rows.length):canonicalGraph?checkCanonicalReliefField(actual,old('actual.bin')):checkReliefFieldGpu(fixture,actual,old('actual.bin'));
      if(envelopeCover){
        if(!canonicalGraph&&!actorDiagnostic)assert.equal(report.result.changedScalarRecords,0,'Cover must not alter the sampled scalar reference graph');
        await timingRead.mapAsync(GPUMapMode.READ);const raw=Buffer.from(timingRead.getMappedRange().slice(0));timingRead.unmap();await save('timestamps.bin',raw);
        const start=raw.readBigUInt64LE(0),end=raw.readBigUInt64LE(8);assert.ok(start<=end);
        report.gpuTiming={timestampsNs:[String(start),String(end)],ms:Number(end-start)/1e6,scope:'Single field+five-scalar-samples dispatch; not bounds-only, FPS, P95 or paired speed acceptance',zeroDurationIsUnresolved:true};
        if(actorDiagnostic)report.gpuTiming.scope='Single intermediate actor-bound diagnostic dispatch; no scalar reference evaluations or FPS acceptance';
        if(!actorDiagnostic){const classify=bytes=>{assert.equal(bytes.length,fixture.rows.length*240);const r={positive:0,negative:0,straddling:0,unknown:0};for(let i=0;i<fixture.rows.length;i++){const at=i*240;if(bytes.readUInt32LE(at+64)===0)r.unknown++;else if(bytes.readFloatLE(at)>0)r.positive++;else if(bytes.readFloatLE(at+4)<0)r.negative++;else r.straddling++;}return r;};
        const reference=loadRocketEvidence(new URL('../docs/evidence/relief-field-gpu-20261112/',import.meta.url),[]);
        const baseline=reference.blob(reference.archive.cases.field.files['probe/actual.bin']);
        report.coverage={candidate:classify(actual),reference:classify(baseline),referenceArchiveSha256:reference.manifest.sha256};}
      }
      const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);report.passed=true;
    }finally{if(scope)report.validationError=(await device.popErrorScope())?.message??null;for(const r of owned.reverse())r.destroy();report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;await save('report.json',report);}
  });
}
const[dawn,out,child]=process.argv.slice(2);assert.ok(dawn&&out);
if(child==='child')await run(resolve(dawn),resolve(out));
else{await mkdir(resolve(out));const logs={stdout:[],stderr:[]};const owner=await runOwnedProcess(process.execPath,[fileURLToPath(import.meta.url),resolve(dawn),join(resolve(out),'probe'),'child'],{deadlineMs:120000,onOutput:(k,b)=>logs[k].push(b)});
  for(const[k,v]of Object.entries(logs))await writeFile(join(out,k+'.log'),Buffer.concat(v));await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;}

import assert from 'node:assert/strict';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {unzipSync} from 'three/examples/jsm/libs/fflate.module.js';
import {loadRayTransport} from '../tests/helpers/ray-transport.mjs';
import {assertPointPairReliefPacket} from '../engine/terrain/relief-source-capability.mjs';
import {specializePointPairReliefSource} from '../shaders/webgpu/point-pair-relief-source.mjs';
import {loadArchivedFrustumDepth} from './analyze-frustum-depth-residual.mjs';
import {analyzePrimaryNormalPrefixes} from './primary-normal-prefix-feasibility.mjs';
import {reliefFieldGpuFixture} from './relief-field-gpu-probe.mjs';
import {reliefSplitSources,reliefSplitEntries} from './relief-split-source.mjs';
import {checkReliefSplitSamples} from './relief-split-check.mjs';
import {checkReliefMissingCamera} from './relief-split-profile.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';
import {runOwnedProcess} from './helpers/owned-process-deadline.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
export function primaryNormalPrefixReferenceSource(original,selector){
  assert.ok(!/\b(?:ownCase96|ownPrefixSamples|ownPrefixCases|primaryPrefixReferenceMain)\b/.test(original));
  return selector.selectStageModuleSource(original+`
struct ownCase96 { ro:vec4f,rd:vec4f,time:vec4f,bases:vec4u,samples0:vec4f,samples1:vec4f, }
@group(1) @binding(1) var<storage,read> ownPrefixCases:array<ownCase96>;
@group(1) @binding(2) var<storage,read_write> ownPrefixSamples:array<vec4f>;
@compute @workgroup_size(64) fn primaryPrefixReferenceMain(@builtin(global_invocation_id) gid:vec3u){
  if(gid.x>=arrayLength(&ownPrefixCases)){return;}let c=ownPrefixCases[gid.x];
  let times=array<f32,5>(c.samples0.x,c.samples0.y,c.samples0.z,c.samples0.w,c.samples1.x);
  for(var k=0u;k<5u;k++){
    let pos=c.ro.xyz+c.rd.xyz*times[k];let ll=globalReliefLatLon(globalReliefDirection(pos));
    let camera=u32(globalRelief[u32(globalRelief[15])+37u]);
    let at=(gid.x*5u+k)*2u;
    ownPrefixSamples[at]=vec4f(globalReliefField(pos),globalReliefSampleHeight(ll.x,ll.y),globalReliefRadialAltitude(pos),globalReliefPointActorMask(pos));
    ownPrefixSamples[at+1u]=vec4f(globalReliefPointSample(pos),globalReliefPointSampleAt(camera,pos));
  }
}`,'primaryPrefixReferenceMain');
}

export async function primaryNormalPrefixGpuFixture(){
  const f=loadArchivedFrustumDepth(),cpu=analyzePrimaryNormalPrefixes();
  assertPointPairReliefPacket(f.field);assert.equal(f.field[0],4);
  const archive=await readFile(new URL('../docs/evidence/primary-segment-feasibility-20261116.zip',import.meta.url));
  assert.equal(sha(archive),'e2b7948939f489e8042b12712dfb60a2d4ca23d7c757039d979b10e9f55e8076');
  const raw=Buffer.from(unzipSync(archive)['probe/output.bin']);
  assert.equal(cpu.rows.length,19);assert.equal(raw.length,19*48);
  const contexts=cpu.rows.map((row,i)=>{
    const at=i*48,p=row.proposal;
    assert.equal(p.status,'proposed');assert.equal(p.t0,raw.readFloatLE(at+32));
    assert.ok(p.t1>p.t0&&p.t1<=raw.readFloatLE(at+36));
    assert.deepEqual(row.pixel,[raw.readFloatLE(at+40),raw.readFloatLE(at+44)]);
    assert.equal(raw.readFloatLE(at+12),1);assert.equal(raw.readFloatLE(at+28),1);
    return {name:'primary-prefix-'+i,pixel:row.pixel,origin:[0,4,8].map(k=>raw.readFloatLE(at+k)),
      direction:[16,20,24].map(k=>raw.readFloatLE(at+k)),t0:p.t0,t1:p.t1};
  });
  const field=Buffer.from(f.field.buffer,f.field.byteOffset,f.field.byteLength);
  const uniform=Buffer.from(f.u.buffer,f.u.byteOffset,f.u.byteLength);
  const h=await loadRayTransport('direct'),selector=h.window.EngineWgslModuleSelector;
  const selectorSource=await readFile(new URL('../shaders/webgpu/wgsl-module-selector.js',import.meta.url),'utf8');
  const adapted=specializePointPairReliefSource(f.source,h.builder.functionRange);
  const sources=reliefSplitSources(adapted,selectorSource,{canonicalGraph:true,tightSmoothstep:true});
  assert.deepEqual(Object.keys(sources),['radial','point','parent','compose']);
  for(const [stage,source]of Object.entries(sources)){
    const names=[...source.matchAll(/\bfn\s+(globalRelief\w+)\s*\(/g)].map(m=>m[1]).sort();
    assert.deepEqual(names,stage==='point'?['globalReliefPointFrameAt','globalReliefPointVector']:[]);
    for(const name of names)assert.equal(selector.functionRange(source,name).text,selector.functionRange(f.source,name).text);
    assert.ok(!/\bfn\s+(?:globalReliefField|airFinitePointAngle)\s*\(/.test(source));
  }
  return {fixture:reliefFieldGpuFixture(field,contexts),field,uniform,contexts,cpu,sources,
    original:f.source,adapted,reference:primaryNormalPrefixReferenceSource(f.source,selector),sourceArchives:f.sourceArchives};
}

export function primaryPrefixSampleReference(work,samples){
  assert.equal(work.length%96,0);const n=work.length/96;
  assert.ok(n>0);assert.equal(samples.length,n*160);
  for(let at=0;at<samples.length;at+=4)assert.ok(Number.isFinite(samples.readFloatLE(at)),'Every original scalar channel must be finite');
  const reference=Buffer.alloc(n*240);
  for(let i=0;i<n;i++){work.copy(reference,i*240,i*96,i*96+80);samples.copy(reference,i*240+80,i*160,(i+1)*160);}
  return reference;
}

async function run(dawn,out){
  await mkdir(out);
  const report={passed:false,errors:[],runs:[],resourcesDestroyed:0,gpuFieldCertified:false,
    clearanceCertified:false,ordinaryAccepted:false,fpsAccepted:false,
    scope:'19 selected primary-prefix domains, canonical sampled GPU enclosure only; not continuous clearance, traversal, full frame or FPS'};
  const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||ArrayBuffer.isView(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  const progress=(phase,label)=>writeFile(join(out,'progress.json'),JSON.stringify({phase,label}));
  try{
    await progress('fixture','authenticated-primary-prefixes');
    const data=await primaryNormalPrefixGpuFixture(),{fixture,field,uniform,sources}=data;
    report.sourceArchives=data.sourceArchives;report.sourceAdaptation='Existing pinned point-pair specialization for bounds packaging; final scalar dependencies unchanged';
    report.policies={canonicalGraph:true,tightSmoothstep:true,portableAngles:false,finiteParentLongitude:false,opaqueActorElision:false};
    for(const [name,value]of Object.entries({'field.bin':field,'uniform.bin':uniform,'input.bin':fixture.input,
      'hierarchy.bin':fixture.packet,'original.wgsl':data.original,'adapted.wgsl':data.adapted,
      'reference.wgsl':data.reference,'contexts.json':data.contexts,'cpu.json':data.cpu}))await save(name,value);
    for(const [name,source]of Object.entries(sources))await save(name+'.wgsl',source);
    report.inputs=Object.fromEntries(Object.entries({field,uniform,input:fixture.input,hierarchy:fixture.packet}).map(([k,v])=>[k,{bytes:v.length,sha256:sha(v)}]));
    const api=await import(pathToFileURL(dawn));Object.assign(globalThis,api.globals);
    await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
      await progress('adapter','high-performance');
      const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
      report.adapter={vendor:adapter.info.vendor,device:adapter.info.device};
      await progress('device','request');const device=await adapter.requestDevice();
      const owned=[],own=r=>(owned.push(r),r);let closing=false,scope=true;
      const lost=device.lost.then(info=>{if(!closing)report.errors.push(info.message);});
      device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));device.pushErrorScope('validation');
      try{
        const entry=(binding,type,minBindingSize)=>({binding,visibility:GPUShaderStage.COMPUTE,buffer:{type,minBindingSize}});
        const b0=device.createBindGroupLayout({entries:[entry(0,'uniform',496),entry(18,'read-only-storage',64)]});
        const b1=device.createBindGroupLayout({entries:[entry(0,'read-only-storage',64),entry(1,'read-only-storage',96),entry(2,'storage',96),entry(3,'uniform',16)]});
        const layout=device.createPipelineLayout({bindGroupLayouts:[b0,b1]}),pipelines={};report.pipelines={};
        for(const [name,code]of Object.entries({...sources,reference:data.reference})){
          await progress('module',name);const start=performance.now(),module=device.createShaderModule({code});
          await progress('validation',name);const info=await module.getCompilationInfo();
          await save(name+'-diagnostics.json',info.messages.map(m=>({type:m.type,message:m.message})));
          assert.ok(!info.messages.some(m=>m.type==='error'));
          await progress('pipeline',name);
          pipelines[name]=await device.createComputePipelineAsync({layout,compute:{module,entryPoint:name==='reference'?'primaryPrefixReferenceMain':reliefSplitEntries[name]}});
          report.pipelines[name]={prepareMs:performance.now()-start,sourceBytes:Buffer.byteLength(code)};
        }
        const upload=(bytes,usage=GPUBufferUsage.STORAGE)=>{assert.ok(bytes.length<=device.limits.maxStorageBufferBindingSize);
          const b=own(device.createBuffer({size:bytes.length,usage:usage|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(b,0,bytes);return b;};
        const ub=upload(uniform,GPUBufferUsage.UNIFORM),fb=upload(field),hb=upload(fixture.packet),ib=upload(fixture.input);
        const allocate=size=>own(device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));
        const work=allocate(19*96),samples=allocate(19*160);
        const role0=upload(new Uint8Array(new Uint32Array([0,0,0,0]).buffer),GPUBufferUsage.UNIFORM);
        const role1=upload(new Uint8Array(new Uint32Array([1,0,0,0]).buffer),GPUBufferUsage.UNIFORM);
        const group=(layout,pairs)=>device.createBindGroup({layout,entries:pairs.map(([binding,buffer])=>({binding,resource:{buffer}}))});
        const g0=group(b0,[[0,ub],[18,fb]]),g1=(output,role)=>group(b1,[[0,hb],[1,ib],[2,output],[3,role]]);
        const actor=g1(work,role0),camera=g1(work,role1),referenceGroup=g1(samples,role0);
        const readback=own(device.createBuffer({size:samples.size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST}));
        const poison=b=>device.queue.writeBuffer(b,0,new Uint32Array(b.size/4).fill(0x7fc01234));
        async function capture(stages,output){
          const encoder=device.createCommandEncoder();
          for(const [name,bind]of stages){const pass=encoder.beginComputePass();pass.setPipeline(pipelines[name]);pass.setBindGroup(0,g0);pass.setBindGroup(1,bind);pass.dispatchWorkgroups(1);pass.end();}
          encoder.copyBufferToBuffer(output,0,readback,0,output.size);device.queue.submit([encoder.finish()]);
          await readback.mapAsync(GPUMapMode.READ);try{return Buffer.from(readback.getMappedRange(0,output.size).slice(0));}finally{readback.unmap();}
        }
        poison(samples);await progress('dispatch','original-reference');
        const actual=await capture([['reference',referenceGroup]],samples);await save('samples.bin',actual);
        const stages=[['radial',actor],['point',actor],['parent',actor],['point',camera],['compose',actor]];
        let firstReference;
        for(let i=0;i<5;i++){
          poison(work);await progress('dispatch','bounds-'+i);
          const bytes=await capture(stages,work);await save('work-'+i+'.bin',bytes);
          const reference=primaryPrefixSampleReference(bytes,actual);
          if(i===0){firstReference=reference;await save('reference-240.bin',reference);}
          const checked=checkReliefSplitSamples(bytes,reference);
          let positive=0;for(let row=0;row<19;row++)if(bytes.readUInt32LE(row*96+64)===2&&bytes.readFloatLE(row*96)>0)positive++;
          report.runs.push({...checked,positiveInGpuModel:positive});
        }
        poison(work);await progress('dispatch','missing-camera');
        const negative=await capture(stages.filter((_,i)=>i!==3),work);await save('missing-camera.bin',negative);
        report.missingCamera=checkReliefMissingCamera(negative,firstReference);
        assert.equal(report.missingCamera.suppressed,report.runs[0].bounded);
        await progress('validation','final');const error=await device.popErrorScope();scope=false;assert.equal(error,null);assert.deepEqual(report.errors,[]);
      }finally{
        try{if(scope){await progress('validation','failure');report.validationError=(await device.popErrorScope())?.message??null;}}
        finally{try{await device.queue.onSubmittedWorkDone();}finally{for(const r of owned.reverse())r.destroy();report.resourcesDestroyed=owned.length;closing=true;device.destroy();await lost;}}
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
      {deadlineMs:180000,onOutput:(name,bytes)=>logs[name].push(bytes)});
    for(const [name,parts]of Object.entries(logs))await writeFile(join(out,name+'.log'),Buffer.concat(parts));
    await writeFile(join(out,'owner.json'),JSON.stringify(owner,null,2));console.log(JSON.stringify(owner));if(!owner.passed)process.exitCode=1;
  }
}

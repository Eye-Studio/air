import { createCharacterPosePass } from '../rhi/character-pose-pass.mjs';
import { fixture, packetsFromProbeCase } from './character-pose-owner.mjs';
import { packCharacterGpuGeometryMetadata, packCharacterGpuGeometryParams,
  characterGpuGeometryAdmissionSeed, validateCharacterGpuGeometryDispatch } from '../engine/character/gpu-geometry-packet.mjs';

const assert = (value,message) => { if (!value) throw Error(message); };

export function geometryOracle(current,previous,uvs,remaps,motionValid) {
  const n=current.length/8, raster=new Float32Array(remaps.length*12), refit=new Float32Array(n*5);
  for(let i=0;i<n;i++) {
    refit.set(current.slice(i*8,i*8+3),i*3);
    refit.set(uvs.slice(i*2,i*2+2),n*3+i*2);
  }
  for(let i=0;i<remaps.length;i++) {
    const s=remaps[i],o=i*12;
    raster.set(current.slice(s*8,s*8+3),o);
    raster.set(current.slice(s*8+4,s*8+7),o+3);
    raster.set(uvs.slice(s*2,s*2+2),o+6);
    raster.set((motionValid?previous:current).slice(s*8,s*8+3),o+8);
  }
  return {raster,refit};
}

function compare(actual,expected,label) {
  assert(actual.length===expected.length,`${label} length`);
  let maxError=0;
  for(let i=0;i<actual.length;i++) {
    const error=Math.abs(actual[i]-expected[i]);
    assert(Number.isFinite(actual[i])&&error<2e-6,`${label}${i}: ${actual[i]} != ${expected[i]}`);
    maxError=Math.max(maxError,error);
  }
  return maxError;
}

export async function runGeometryQa() {
  assert(navigator.gpu,'WebGPU unavailable');
  const adapter=await navigator.gpu.requestAdapter(); assert(adapter,'No adapter');
  const device=await adapter.requestDevice(), owned=[], errors=[], results=[];
  device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
  const alloc=(size,usage,label)=>{const b=device.createBuffer({size,usage,label});owned.push(b);return b;};
  let owner;
  try {
    const sources=[];
    for(const name of ['character-skinning','character-support','character-geometry-pack']) {
      const response=await fetch(`../shaders/compute/${name}.wgsl`);
      assert(response.ok,`Shader ${name} ${response.status}`);sources.push(await response.text());
    }
    owner=await createCharacterPosePass(device,{skinningSource:sources[0],supportSource:sources[1],maxSlots:2});
    device.pushErrorScope('validation');
    const entries=Array.from({length:9},(_,binding)=>({binding,visibility:GPUShaderStage.COMPUTE,
      buffer:{type:binding===4?'uniform':binding<4||binding===8?'read-only-storage':'storage'}}));
    const bgl=device.createBindGroupLayout({entries});
    const layout=device.createPipelineLayout({bindGroupLayouts:[bgl]});
    const module=device.createShaderModule({code:sources[2]});
    const info=await module.getCompilationInfo();
    assert(!info.messages.some(m=>m.type==='error'),info.messages.map(m=>m.message).join('\n'));
    const pipelines=[];
    for(const entryPoint of ['characterGeometryPack','characterGeometryFinalize']) {
      pipelines.push(await device.createComputePipelineAsync({layout,compute:{module,entryPoint}}));
    }
    const compileError=await device.popErrorScope(); assert(!compileError,compileError?.message);

    const runCase=async ({name,input,previousInput,currentExpected,previousExpected,uvs,remaps,
      motionValid=true,omit=false,omitFinalize=false,stalePrevious=false,badRemap=false,badSeed=false,badSupport=false})=>{
      const priorEncoder=device.createCommandEncoder(), prior=owner.encode(priorEncoder,previousInput);
      device.queue.submit([priorEncoder.finish()]);owner.afterSubmit(priorEncoder);
      const encoder=device.createCommandEncoder(), current=owner.encode(encoder,input);
      const n=current.counts.vertexCount;
      const meta=packCharacterGpuGeometryMetadata({revision:1,fullCount:n,compactCount:remaps.length,
        sourceCapacity:current.counts.vertexCapacity,uvs,remaps});
      const params=packCharacterGpuGeometryParams({revision:1,fullCount:n,compactCount:remaps.length,
        sourceCapacity:current.counts.vertexCapacity,supportGroupCount:current.counts.groupCount,
        currentEpoch:current.poseEpoch,previousEpoch:prior.poseEpoch+(stalePrevious?1:0),motionValid});
      const st=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
      const mb=alloc(meta.byteLength,st,'geometry-metadata');
      const ub=alloc(32,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,'geometry-params');
      const rb=alloc(meta.rasterByteLength+16,st|GPUBufferUsage.VERTEX,'geometry-raster');
      const fb=alloc(meta.refitByteLength+16,st,'geometry-refit');
      const ab=alloc(32,st,'geometry-admission');
      const words=meta.storage;if(badRemap)words[0]=n;
      device.queue.writeBuffer(mb,0,words);device.queue.writeBuffer(ub,0,params.params);
      const seed=characterGpuGeometryAdmissionSeed(current.poseEpoch);if(badSeed)seed[1]=2;
      device.queue.writeBuffer(ab,0,seed);
      const guards=Uint32Array.of(0x12345678,0x76543210,0xabcdef01,0x0fedcba9);
      device.queue.writeBuffer(rb,meta.rasterByteLength,guards);device.queue.writeBuffer(fb,meta.refitByteLength,guards);
      device.queue.writeBuffer(ab,16,guards);
      const resources=[current.poseBuffer,prior.poseBuffer,mb,current.supportBuffer,ub,rb,fb,ab,prior.supportBuffer];
      validateCharacterGpuGeometryDispatch(meta,params,{currentFloatCapacity:current.poseBuffer.size/4,
        previousFloatCapacity:prior.poseBuffer.size/4,supportFloatCapacity:current.supportBuffer.size/4,
        rasterFloatCapacity:rb.size/4,refitFloatCapacity:fb.size/4,admissionWordCapacity:ab.size/4,
        maxWorkgroupsPerDimension:device.limits.maxComputeWorkgroupsPerDimension});
      const group=device.createBindGroup({layout:bgl,entries:resources.map((buffer,binding)=>({binding,resource:{buffer}}))});
      if(badSupport) {
        // Corrupt only final affine padding AFTER support, before geometry consumption.
        const patch=alloc(4,GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST,'support-negative');
        device.queue.writeBuffer(patch,0,Uint32Array.of(0x7fc00000));
        encoder.copyBufferToBuffer(patch,0,current.supportBuffer,current.modelByteOffset+12,4);
      }
      for(let i=omit?1:0;i<(omitFinalize?1:2);i++) {
        const pass=encoder.beginComputePass();pass.setPipeline(pipelines[i]);pass.setBindGroup(0,group);
        pass.dispatchWorkgroups(i?1:params.packGroupCount);pass.end();
      }
      const read=alloc(rb.size+fb.size+ab.size,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ,'geometry-readback');
      encoder.copyBufferToBuffer(rb,0,read,0,rb.size);
      encoder.copyBufferToBuffer(fb,0,read,rb.size,fb.size);
      encoder.copyBufferToBuffer(ab,0,read,rb.size+fb.size,ab.size);
      device.queue.submit([encoder.finish()]);owner.afterSubmit(encoder);
      await read.mapAsync(GPUMapMode.READ);
      const payload=read.getMappedRange().slice(0);read.unmap();
      const floats=new Float32Array(payload), bits=new Uint32Array(payload), aOffset=(rb.size+fb.size)/4;
      for(const offset of [meta.rasterFloatCount,rb.size/4+meta.refitFloatCount,aOffset+4]) {
        assert(guards.every((g,i)=>bits[offset+i]===g),`${name} suffix guard overwritten`);
      }
      const rejected=omit||omitFinalize||stalePrevious||badRemap||badSeed||badSupport;
      assert(bits[aOffset]===current.poseEpoch,`${name} admission epoch`);
      assert(bits[aOffset+1]===(rejected?1:0),`${name} wrong admission ${bits[aOffset+1]}`);
      let rasterError=null,refitError=null;
      if(!rejected) {
        const expected=geometryOracle(currentExpected,previousExpected,uvs,remaps,motionValid);
        rasterError=compare(floats.slice(0,meta.rasterFloatCount),expected.raster,`${name} raster`);
        refitError=compare(floats.slice(rb.size/4,rb.size/4+meta.refitFloatCount),expected.refit,`${name} refit`);
      }
      results.push({name,status:rejected?'REJECTED':'PASS',vertices:n,compact:remaps.length,rasterError,refitError});
      owner.release(current);owner.release(prior);
      await owner.retireStatic(input.staticPacket);
      if(input.staticPacket!==previousInput.staticPacket)await owner.retireStatic(previousInput.staticPacket);
    };
    const smallInput=fixture(), previousInput=fixture(65,.5,1,smallInput.staticPacket);
    const expected=t=>Float32Array.from(Array.from({length:65},(_,i)=>[i*.01,1+i*.01+t,0,0,0,1,0,0]).flat());
    const uvs=Float32Array.from(Array.from({length:130},(_,i)=>i*.001));
    const remaps=Uint32Array.of(64,0,64,32);
    const small={input:smallInput,previousInput,currentExpected:expected(0),previousExpected:expected(.5),uvs,remaps};
    for(const options of [{name:'compact remap + prior pose'},{name:'motion reset',motionValid:false},
      {name:'stale previous epoch',stalePrevious:true},{name:'missing pack',omit:true},
      {name:'missing finalize',omitFinalize:true},
      {name:'bad remap',badRemap:true},{name:'bad admission seed',badSeed:true},
      {name:'poisoned support affine padding',badSupport:true}]) await runCase({...small,...options});
    const fixtures=[];
    for(const mode of ['idle','running','jumping']) {
      const response=await fetch(`../.air-agents/evidence/character-geometry-browser-20261011/authored-${mode}.json`);
      assert(response.ok,`Generate full geometry fixtures first (${response.status})`);fixtures.push(await response.json());
    }
    for(let i=0;i<fixtures.length;i++) {
      const c=fixtures[i].cases[0],p=fixtures[Math.max(0,i-1)].cases[0],n=c.expected.length/8;
      const uvs=Float32Array.from(fixtures[i].geometry_uvs);
      assert(n===65691&&uvs.length===n*2,'Full authored geometry missing');
      const remaps=Uint32Array.from({length:n},(_,j)=>n-1-j);
      await runCase({name:c.name,input:packetsFromProbeCase(c,i+1),previousInput:packetsFromProbeCase(p,i),
        currentExpected:Float32Array.from(c.expected),previousExpected:Float32Array.from(p.expected),uvs,remaps,
        motionValid:i!==0});
    }
    await owner.dispose();await device.queue.onSubmittedWorkDone();
    assert(errors.length===0,errors.join('\n'));
    return {status:'PASS',adapter:{vendor:adapter.info.vendor,architecture:adapter.info.architecture},results,errors,
      scope:'Actual GPU consumer packing only; not game/PRESENTED history/FPS/M4 acceptance'};
  } finally {if(owner)await owner.dispose();for(const b of owned)b.destroy();device.destroy();}
}

if(typeof document!=='undefined') {
  const button=document.getElementById('run'),output=document.getElementById('result');
  button?.addEventListener('click',async()=>{
    button.disabled=true;output.textContent='Running real GPU producer/consumer chain...';
    try{output.textContent=JSON.stringify(await runGeometryQa(),null,2);}
    catch(error){output.textContent=`FAIL\n${error.stack}`;console.error(error);}
    finally{button.disabled=false;}
  });
}

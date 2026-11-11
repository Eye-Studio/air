import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createExposureMeterWGSL,decodeExposureMeter} from '../shaders/webgpu/exposure-meter.mjs';
import {withDawnRuntime} from './dawn-runtime-owner.mjs';

export const policies=Object.freeze([
  Object.freeze({name:'legacy',rejectBlackTail:false,classifyDarkEmpty:false}),
  Object.freeze({name:'protected',rejectBlackTail:true,classifyDarkEmpty:false}),
  Object.freeze({name:'darkEmpty',rejectBlackTail:true,classifyDarkEmpty:true}),
]);
export function makeCases() {
  return [
    ['allblack',()=>0],['allNaN',()=>NaN],['halfblack',i=>i%16<8?0:.3],
    ['onewholelitquarter',i=>i<128&&i%16>=8?.3:0],['uniformnight',()=>.0005],
    ['subthreshold',()=>1e-9],['threshold',()=>1e-8],['mixedinvalidblack',i=>i%16<8?0:NaN],
  ].map(([name,value])=>({name,data:Float32Array.from(Array.from({length:256},(_,i)=>[value(i),value(i),value(i),1]).flat())}));
}
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const groups={allblack:[0,0,0,0],allNaN:[NaN,NaN,NaN,NaN],halfblack:[0,.3,0,.3],
  onewholelitquarter:[0,.3,0,0],uniformnight:[.0005,.0005,.0005,.0005],
  subthreshold:[1e-9,1e-9,1e-9,1e-9],threshold:[1e-8,1e-8,1e-8,1e-8],mixedinvalidblack:[0,NaN,0,NaN]};

export function verifyRaw(name,policy,bytes,protectedBytes) {
  assert.equal(bytes.length,32);assert.ok(groups[name]);assert.ok(policies.includes(policy));
  const values=Float32Array.from({length:8},(_,i)=>bytes.readFloatLE(i*4));
  assert.ok(Array.from(values).every(Number.isFinite),'Finite reduction, no poison');
  let accepted=0,dark=0,logsum=0;
  const boundary=name==='threshold'&&policy.rejectBlackTail;
  for(let g=0;g<4;g++) {
    const luma=groups[name][g],count=values[g*2+1],sum=values[g*2];
    let accepts=Number.isFinite(luma)&&(!policy.rejectBlackTail||luma>=1e-8);
    // Input1e-8 is a boundary through a rounded RGB dot product. Authenticate
    // against protected behavior, not an assumed exact real-valued equality.
    if(boundary) {
      const reference=policy.name==='protected'?bytes:protectedBytes;assert.ok(reference);
      const referenceCount=reference.readFloatLE(g*8+4);assert.ok(referenceCount===0||referenceCount===64);
      accepts=referenceCount===64;
    }
    if(accepts) {
      assert.equal(count,64);const expected=Math.max(1e-4,Math.min(64,luma));
      assert.ok(Math.abs(Math.exp(sum/64)-expected)<1e-7,'Independent uniform-group luminance');
      accepted+=64;logsum+=64*Math.log(expected);
      if(policy.classifyDarkEmpty)assert.deepEqual(bytes.subarray(g*8,g*8+8),protectedBytes.subarray(g*8,g*8+8),'Accepted groups must remain raw-byte exact');
    } else {
      assert.equal(count,0);
      const validDark=Number.isFinite(luma);
      const expected=policy.classifyDarkEmpty&&validDark?-64:0;
      assert.equal(sum,expected,'Exact dark-valid .x count or invalid zero');
      if(expected<0)dark+=64;
    }
  }
  const decoded=decodeExposureMeter(values,{classifyDarkEmpty:policy.classifyDarkEmpty});
  if(accepted) {
    assert.equal(decoded.samples,accepted);assert.ok(Math.abs(decoded.luminance-Math.exp(logsum/accepted))<1e-7);
    if(policy.classifyDarkEmpty) {
      const protectedValue=decodeExposureMeter(Float32Array.from({length:8},(_,i)=>protectedBytes.readFloatLE(i*4)));
      assert.equal(decoded.luminance,protectedValue.luminance);assert.equal(decoded.samples,protectedValue.samples);
      assert.equal(decoded.darkSamples,dark);assert.equal(decoded.darkEmpty,false);
    }
  } else if(policy.classifyDarkEmpty&&dark===256) {
    assert.deepEqual(decoded,{luminance:1e-4,samples:0,darkSamples:256,darkEmpty:true});
  } else assert.equal(decoded,null,'All-invalid or partial-invalid dark frames are absent');
  return {decoded,acceptedSamples:accepted,darkMarkerSamples:dark,boundaryClassification:boundary?(accepted?'accepted':'dark-or-absent'):null};
}

export async function run(dawn,destination) {
  const out=resolve(destination);await mkdir(out);
  const save=(name,value)=>writeFile(join(out,name),typeof value==='string'||ArrayBuffer.isView(value)?value:JSON.stringify(value,null,2),{flag:'wx'});
  const report={schema:1,passed:false,scope:'Isolated actual32B exposure reduction and decoder; not ordinary orbital image, exposure adaptation, native parity or FPS',
    owner:{pid:process.pid,startedAt:new Date().toISOString(),deadlineMs:90000,terminal:false},
    errors:[],policies:[],inputs:[],records:[],lifecycle:{allocated:0,destroyed:0,deviceDestroyed:false,deviceLostResolved:false,queueCompleted:false,validationPopped:false}};
  const timer=setTimeout(async()=>{
    report.errors.push('Owned90second deadline exceeded; no retry');report.passed=false;
    try{await save('deadline.json',report);}finally{process.exit(124);}
  },90000);
  try {
    await save('owner-start.json',report.owner);
    const sourceBytes=await readFile(new URL('../shaders/webgpu/exposure-meter.mjs',import.meta.url));
    report.source={path:'shaders/webgpu/exposure-meter.mjs',sha256:sha(sourceBytes)};
    const cases=makeCases();
    for(const c of cases) {
      const bytes=Buffer.from(c.data.buffer);await save('input-'+c.name+'.f32.bin',bytes);
      report.inputs.push({name:c.name,file:'input-'+c.name+'.f32.bin',sha256:sha(bytes),bytes:bytes.length,
        format:'rgba32float',width:16,height:16,nanRGB:c.data.filter((v,i)=>i%4!==3&&Number.isNaN(v)).length});
    }
    const api=await import(pathToFileURL(resolve(dawn)).href);Object.assign(globalThis,api.globals);
    await withDawnRuntime(api.create(['backend=d3d12']),async gpu=>{
      const adapter=await gpu.requestAdapter({powerPreference:'high-performance'});assert.ok(adapter&&!adapter.info.isFallbackAdapter);
      report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture,device:adapter.info.device,description:adapter.info.description};
      const device=await adapter.requestDevice(),owned=[];
      const own=resource=>{owned.push(resource);report.lifecycle.allocated++;return resource;};
      let closing=false,scope=false;
      const lost=device.lost.then(info=>{report.lifecycle.deviceLostResolved=true;report.lifecycle.loss={reason:info.reason,message:info.message};if(!closing)report.errors.push('Unexpected device loss: '+info.message);});
      const uncaptured=event=>report.errors.push('GPU: '+event.error.message);device.addEventListener('uncapturederror',uncaptured);
      try {
        device.pushErrorScope('validation');scope=true;
        const texture=own(device.createTexture({size:[16,16],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST}));
        const output=own(device.createBuffer({size:32,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST}));
        const readback=own(device.createBuffer({size:32,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ}));
        const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.COMPUTE,texture:{sampleType:'unfilterable-float'}},
          {binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}}]});
        const group=device.createBindGroup({layout,entries:[{binding:0,resource:texture.createView()},{binding:1,resource:{buffer:output}}]});
        const protectedResults=new Map();
        for(const policy of policies) {
          const code=createExposureMeterWGSL(policy);await save(policy.name+'.wgsl',code);
          report.policies.push({...policy,wgslSha256:sha(code)});
          const module=device.createShaderModule({label:policy.name,code});
          const messages=(await module.getCompilationInfo()).messages.map(m=>({type:m.type,message:m.message,lineNum:m.lineNum,linePos:m.linePos}));
          await save(policy.name+'-compilation.json',messages);assert.ok(messages.every(m=>m.type!=='error'));
          const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module,entryPoint:'meter'}});
          for(const c of cases) {
            device.queue.writeTexture({texture},c.data,{bytesPerRow:256},[16,16]);
            const poison=new Float32Array(8).fill(NaN);device.queue.writeBuffer(output,0,poison);device.queue.writeBuffer(readback,0,poison);
            const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass({label:policy.name+'-'+c.name});
            try{pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(2,2);}finally{pass.end();}
            encoder.copyBufferToBuffer(output,0,readback,0,32);device.queue.submit([encoder.finish()]);
            let bytes;
            try{await readback.mapAsync(GPUMapMode.READ);bytes=Buffer.from(readback.getMappedRange().slice(0));}
            finally{if(readback.mapState!=='unmapped')readback.unmap();}
            const file=policy.name+'-'+c.name+'.bin';await save(file,bytes);
            const record={name:c.name,policy:policy.name,file,sha256:sha(bytes),passed:false};report.records.push(record);
            Object.assign(record,verifyRaw(c.name,policy,bytes,protectedResults.get(c.name)));record.passed=true;
            if(policy.name==='protected')protectedResults.set(c.name,bytes);
          }
        }
      } finally {
        if(scope)try{const error=await device.popErrorScope();report.lifecycle.validationPopped=true;if(error)report.errors.push('Validation: '+error.message);}catch(error){report.errors.push(String(error));}
        try{await device.queue.onSubmittedWorkDone();report.lifecycle.queueCompleted=true;}catch(error){report.errors.push('Queue: '+String(error));}
        for(const resource of owned.reverse())try{
          if('mapState' in resource&&resource.mapState!=='unmapped')resource.unmap();resource.destroy();report.lifecycle.destroyed++;
        }catch(error){report.errors.push('Cleanup: '+String(error));}
        closing=true;device.destroy();report.lifecycle.deviceDestroyed=true;await lost;device.removeEventListener('uncapturederror',uncaptured);
      }
    });
  } catch(error){report.errors.push(error.stack||String(error));}
  finally {
    clearTimeout(timer);report.owner.terminal=true;report.owner.finishedAt=new Date().toISOString();
    const life=report.lifecycle;
    report.passed=report.errors.length===0&&report.records.length===24&&report.records.every(r=>r.passed)
      &&life.allocated===3&&life.destroyed===3&&life.deviceDestroyed&&life.deviceLostResolved&&life.queueCompleted&&life.validationPopped;
    await save('report.json',report);
  }
  return report;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [dawn,destination]=process.argv.slice(2);
  if(!dawn||!destination)throw Error('Usage: node tools/exposure-dark-empty-gpu.mjs <dawn/index.js> <fresh-output-directory>');
  const report=await run(dawn,destination);console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;
}

import {triangleLaunchIntervalSource} from '../engine/water/triangle-launch-interval.mjs';
import {triangleSlabOffsetsSource} from '../engine/water/triangle-slab-offsets.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';
import {offsetsCases,floatBits,bitsFloat} from './triangle-slab-offsets-fixture.mjs';
const button=document.querySelector('#run'),output=document.querySelector('#result');
button.onclick=async()=>{
  button.disabled=true;let device;const owned=[],errors=[];
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  try{
    const adapter=await navigator.gpu?.requestAdapter();assert(adapter,'WebGPU adapter unavailable');
    device=await adapter.requestDevice();device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const cases=offsetsCases(),candidate=extractUniqueFunction(triangleSlabOffsetsSource,'triangleSlabOffsets');
    const noFallback=candidate.replace('fn triangleSlabOffsets(','fn offsetsNoFallback(')
      .replace('return triangleSlabOffsetsReference(lo,hi,o);','return TriangleSlabOffsets(OccupiedClipInterval(0.0,0.0,0u),OccupiedClipInterval(0.0,0.0,0u));');
    const mutant=candidate.replace('fn triangleSlabOffsets(','fn offsetsWrongEndpoint(')
      .replace('OccupiedClipInterval(lower.x,upper.y,1u)','OccupiedClipInterval(lower.y,upper.y,1u)');
    const unchecked=candidate.replace('fn triangleSlabOffsets(','fn offsetsNoPlaneAdmission(')
      .replace('&&occupiedClipNormalOrZeroBits(bitcast<u32>(lo))\n    &&occupiedClipNormalOrZeroBits(bitcast<u32>(hi))','');
    assert(noFallback!==candidate&&mutant!==candidate&&!unchecked.includes('bitcast<u32>(lo)'),'Mutation seams');
    const code=triangleLaunchIntervalSource+noFallback+mutant+unchecked+`
struct Input { planes:vec4u, origin:vec4u }
@group(0) @binding(0) var<storage,read> inputs:array<Input>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4u>;
fn packOffset(v:OccupiedClipInterval)->vec4u{return vec4u(bitcast<u32>(v.lo),bitcast<u32>(v.hi),v.valid,0u);}
fn storeOffsets(at:u32,v:TriangleSlabOffsets){results[at]=packOffset(v.near);results[at+1u]=packOffset(v.far);}
@compute @workgroup_size(64) fn compare(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&inputs)){return;}let p=inputs[i];
  let lo=bitcast<f32>(p.planes.x);let hi=bitcast<f32>(p.planes.y);
  let o=OccupiedClipInterval(bitcast<f32>(p.origin.x),bitcast<f32>(p.origin.y),p.origin.z);
  storeOffsets(i*10u,triangleSlabOffsetsReference(lo,hi,o));
  storeOffsets(i*10u+2u,triangleSlabOffsets(lo,hi,o));
  storeOffsets(i*10u+4u,offsetsNoFallback(lo,hi,o));
  storeOffsets(i*10u+6u,offsetsWrongEndpoint(lo,hi,o));
  storeOffsets(i*10u+8u,offsetsNoPlaneAdmission(lo,hi,o));
}`;
    const make=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
    const input=make(cases.length*32,128|8),result=make(cases.length*160,128|4),read=make(cases.length*160,1|8);
    device.queue.writeBuffer(input,0,Uint32Array.from(cases.flatMap(c=>[
      floatBits(c.lo),floatBits(c.hi),0,0,floatBits(c.o[0]),floatBits(c.o[1]),c.o[2],0])));
    device.pushErrorScope('validation');const module=device.createShaderModule({code});
    const info=await module.getCompilationInfo();assert(!info.messages.some(m=>m.type==='error'),JSON.stringify(info.messages));
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'compare'}});
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:result}}]});
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(cases.length/64));pass.end();
    encoder.copyBufferToBuffer(result,0,read,0,result.size);device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();const validation=await device.popErrorScope();assert(!validation,validation?.message);
    await read.mapAsync(1);const words=new Uint32Array(read.getMappedRange().slice(0));read.unmap();
    let fast=0,fallback=0,mutantRejected=0,contained=0,identities=0,bitAdmissionMutantRejected=0;
    for(let i=0;i<cases.length;i++){
      const c=cases[i],at=i*40;if(c.fast)fast++;else fallback++;
      for(let pair=0;pair<2;pair++){
        const j=at+pair*4,plane=pair===0?c.lo:c.hi;
        for(let lane=0;lane<3;lane++)assert(words[j+lane]===words[j+8+lane],`Mismatch case ${i} pair ${pair} lane ${lane}`);
        if(c.fast){
          assert(words[j+10]===1,`Independent fast validity ${i}/${pair}`);
          for(let lane=0;lane<3;lane++)assert(words[j+lane]===words[j+16+lane],`Fast branch not exercised ${i}/${pair}`);
          for(const endpoint of [0,1]){
            const right=-c.o[1-endpoint];let exact;
            if(plane===0)exact=right;else if(right===0)exact=plane;else if(plane===-right)exact=0;
            if(exact!==undefined){assert(words[j+8+endpoint]===floatBits(exact),`Exact identity ${i}/${pair}/${endpoint}`);identities++;}
          }
        }else assert(words[j+18]===0,`Unsupported gate ${i}/${pair}`);
        if([0,1,2].some(lane=>words[j+lane]!==words[j+24+lane]))mutantRejected++;
        if([0,1,2].some(lane=>words[j+lane]!==words[j+32+lane]))bitAdmissionMutantRejected++;
        if(words[j+2]){
          assert(bitsFloat(words[j])<=plane-c.o[1],`Lower enclosure ${i}/${pair}: ${JSON.stringify({c,lower:bitsFloat(words[j]),upper:bitsFloat(words[j+1])})}`);
          assert(bitsFloat(words[j+1])>=plane-c.o[0],`Upper enclosure ${i}/${pair}`);contained++;
        }
      }
    }
    assert(fast>8000&&fallback>100&&mutantRejected>100&&identities>100,'Coverage');
    assert(!errors.length,errors.join('\n'));
    output.textContent=JSON.stringify({passed:true,cases:cases.length,fast,fallback,mutantRejected,bitAdmissionMutantRejected,contained,identities,
      adapter:{vendor:adapter.info?.vendor,architecture:adapter.info?.architecture,description:adapter.info?.description},
      comparison:'canonical paired adds vs grouped bits; no-fallback coverage; independent identities/enclosures',errors},null,2);
  }catch(error){output.textContent=JSON.stringify({passed:false,error:error.message,errors},null,2);}
  finally{if(device){await device.queue.onSubmittedWorkDone().catch(()=>{});for(const b of owned)b.destroy();device.destroy();}button.disabled=false;}
};

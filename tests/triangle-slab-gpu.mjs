import {triangleLaunchIntervalSource} from '../engine/water/triangle-launch-interval.mjs';
import {triangleSlabDivisionSource} from '../engine/water/triangle-slab-division.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';
import {slabDivisionCases,floatBits,bitsFloat} from './triangle-slab-fixture.mjs';
const button=document.querySelector('#run'),output=document.querySelector('#result');
button.onclick=async()=>{
  button.disabled=true;let device;const owned=[],errors=[];
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  try{
    const adapter=await navigator.gpu?.requestAdapter();assert(adapter,'WebGPU adapter unavailable');
    device=await adapter.requestDevice();device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const cases=slabDivisionCases(),candidate=extractUniqueFunction(triangleSlabDivisionSource,'triangleSlabDivide');
    const noFallback=candidate.replace('fn triangleSlabDivide(', 'fn slabNoFallback(')
      .replace('return triangleSlabDivideReference(near,far,denom);','return TriangleSlabDivision(0.0,0.0,0u);');
    const mutant=candidate.replace('fn triangleSlabDivide(', 'fn slabWrongExtrema(')
      .replace('min(lower.x,lower.y),max(upper.z,upper.w)','max(lower.x,lower.y),min(upper.z,upper.w)');
    assert(noFallback!==candidate&&mutant.includes('max(lower.x,lower.y)'),'Mutation seams');
    const code=triangleLaunchIntervalSource+noFallback+mutant+`
struct Input { near:vec4u, far:vec4u, denominator:vec4u }
@group(0) @binding(0) var<storage,read> inputs:array<Input>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4u>;
fn packSlab(v:TriangleSlabDivision)->vec4u{return vec4u(bitcast<u32>(v.lo),bitcast<u32>(v.hi),v.valid,0u);}
@compute @workgroup_size(64) fn compare(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&inputs)){return;}let p=inputs[i];
  let a=OccupiedClipInterval(bitcast<f32>(p.near.x),bitcast<f32>(p.near.y),p.near.z);
  let b=OccupiedClipInterval(bitcast<f32>(p.far.x),bitcast<f32>(p.far.y),p.far.z);let d=bitcast<f32>(p.denominator.x);
  results[i*4u]=packSlab(triangleSlabDivideReference(a,b,d));
  results[i*4u+1u]=packSlab(triangleSlabDivide(a,b,d));
  results[i*4u+2u]=packSlab(slabNoFallback(a,b,d));
  results[i*4u+3u]=packSlab(slabWrongExtrema(a,b,d));
}`;
    const make=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
    const input=make(cases.length*48,128|8),result=make(cases.length*64,128|4),read=make(cases.length*64,1|8);
    device.queue.writeBuffer(input,0,Uint32Array.from(cases.flatMap(c=>[
      floatBits(c.near[0]),floatBits(c.near[1]),c.near[2],0,
      floatBits(c.far[0]),floatBits(c.far[1]),c.far[2],0,floatBits(c.denom),0,0,0])));
    device.pushErrorScope('validation');const module=device.createShaderModule({code});
    const info=await module.getCompilationInfo();assert(!info.messages.some(m=>m.type==='error'),JSON.stringify(info.messages));
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'compare'}});
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:result}}]});
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(cases.length/64));pass.end();
    encoder.copyBufferToBuffer(result,0,read,0,result.size);device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();const validation=await device.popErrorScope();assert(!validation,validation?.message);
    await read.mapAsync(1);const words=new Uint32Array(read.getMappedRange().slice(0));read.unmap();
    let fast=0,fallback=0,mutantRejected=0,contained=0;
    for(let i=0;i<cases.length;i++){
      const c=cases[i],at=i*16;
      for(let lane=0;lane<3;lane++)assert(words[at+lane]===words[at+4+lane],`Mismatch case ${i} lane ${lane}: ${words[at+lane]} != ${words[at+4+lane]}`);
      if(c.fast){fast++;for(let lane=0;lane<3;lane++)assert(words[at+lane]===words[at+8+lane],`Fast branch not exercised case ${i}`);}
      else{fallback++;assert(words[at+10]===0,`Gate admitted unsupported case ${i}`);}
      if([0,1,2].some(lane=>words[at+lane]!==words[at+12+lane]))mutantRejected++;
      if(c.fast){
        assert(words[at+6]===1,`Independent fast-domain validity ${i}`);
        if(c.denom===1){
          assert(words[at+4]===floatBits(Math.min(...c.near.slice(0,2))||0),`Exact unit lower ${i}`);
          assert(words[at+5]===floatBits(Math.max(...c.far.slice(0,2))||0),`Exact unit upper ${i}`);
        }
        if(c.near[0]===0&&c.near[1]===0)assert(words[at+4]===0,`Exact positive zero lower ${i}`);
        if(c.far[0]===0&&c.far[1]===0)assert(words[at+5]===0,`Exact positive zero upper ${i}`);
      }
      if(words[at+2]&&Number.isFinite(c.denom)&&c.denom>0){
        assert(bitsFloat(words[at])<=Math.min(c.near[0]/c.denom,c.near[1]/c.denom),`Lower containment ${i}`);
        assert(bitsFloat(words[at+1])>=Math.max(c.far[0]/c.denom,c.far[1]/c.denom),`Upper containment ${i}`);contained++;
      }
    }
    assert(fast>8000&&fallback>100&&mutantRejected>100,'Coverage including rejected wrong-extrema control');
    assert(!errors.length,errors.join('\n'));
    output.textContent=JSON.stringify({passed:true,cases:cases.length,fast,fallback,mutantRejected,contained,comparison:'reference/candidate bit equality; fast branch coverage; f64 containment',errors},null,2);
  }catch(error){output.textContent=JSON.stringify({passed:false,error:error.message,errors},null,2);}
  finally{if(device){await device.queue.onSubmittedWorkDone().catch(()=>{});for(const b of owned)b.destroy();device.destroy();}button.disabled=false;}
};

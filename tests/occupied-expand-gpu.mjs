import {createOccupiedRayClipWGSL} from '../engine/water/occupied-ray-clip-source.mjs';
import {extractUniqueFunction,extractUniqueStruct} from '../engine/water/wgsl-function-source.mjs';
import {expansionCases,referenceExpansion} from './occupied-expand-fixture.mjs';
const button=document.querySelector('#run'),output=document.querySelector('#result');
button.onclick=async()=>{
  button.disabled=true;let device;const owned=[],errors=[];
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  try{
    const adapter=await navigator.gpu?.requestAdapter();assert(adapter,'WebGPU adapter unavailable');
    device=await adapter.requestDevice();device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const source=createOccupiedRayClipWGSL(),cases=expansionCases();
    const common=extractUniqueStruct(source,'OccupiedClipInterval')+['occupiedClipNormalOrZeroBits','occupiedClipNormalOrZero','occupiedClipStep','occupiedClipExpand'].map(n=>extractUniqueFunction(source,n)).join('\n');
    const code=common+`
fn oldExpand(value:f32,steps:u32)->OccupiedClipInterval{
  var lo=value;var hi=value;
  for(var i=0u;i<steps;i++){lo=occupiedClipStep(lo,false);hi=occupiedClipStep(hi,true);}
  if(!occupiedClipNormalOrZero(lo)||!occupiedClipNormalOrZero(hi)){return OccupiedClipInterval(0.0,0.0,0u);}
  return OccupiedClipInterval(lo,hi,1u);
}
@group(0) @binding(0) var<storage,read> inputs:array<vec2u>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4u>;
@compute @workgroup_size(64) fn compare(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&inputs)){return;}let input=inputs[i];
  let old=oldExpand(bitcast<f32>(input.x),input.y);let next=occupiedClipExpand(bitcast<f32>(input.x),input.y);
  results[i*2u]=vec4u(bitcast<u32>(old.lo),bitcast<u32>(old.hi),old.valid,0u);
  results[i*2u+1u]=vec4u(bitcast<u32>(next.lo),bitcast<u32>(next.hi),next.valid,0u);
}`;
    const make=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
    const input=make(cases.length*8,128|8),result=make(cases.length*32,128|4),read=make(cases.length*32,1|8);
    device.queue.writeBuffer(input,0,Uint32Array.from(cases.flat()));
    device.pushErrorScope('validation');const module=device.createShaderModule({code});
    const info=await module.getCompilationInfo();assert(!info.messages.some(m=>m.type==='error'),JSON.stringify(info.messages));
    const p=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'compare'}});
    const group=device.createBindGroup({layout:p.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:result}}]});
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(p);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(cases.length/64));pass.end();
    encoder.copyBufferToBuffer(result,0,read,0,result.size);device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();const validation=await device.popErrorScope();assert(!validation,validation?.message);
    await read.mapAsync(1);const words=new Uint32Array(read.getMappedRange().slice(0));read.unmap();
    for(let i=0;i<cases.length;i++){
      const expected=referenceExpansion(...cases[i]);
      for(let lane=0;lane<3;lane++)assert(words[i*8+lane]===expected[lane]&&words[i*8+4+lane]===expected[lane],`Mismatch at case ${i} lane ${lane}`);
    }
    assert(!errors.length,errors.join('\n'));output.textContent=JSON.stringify({passed:true,cases:cases.length,comparison:'old GPU / new GPU / independent CPU bits',errors},null,2);
  }catch(error){output.textContent=JSON.stringify({passed:false,error:error.message,errors},null,2);}
  finally{if(device){await device.queue.onSubmittedWorkDone().catch(()=>{});for(const b of owned)b.destroy();device.destroy();}button.disabled=false;}
};

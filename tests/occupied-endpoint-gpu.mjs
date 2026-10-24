import {createOccupiedRayClipWGSL} from '../engine/water/occupied-ray-clip-source.mjs';
import {createOccupiedIntervalWGSL} from '../engine/water/occupied-interval-source.mjs';
import {extractUniqueFunction,extractUniqueStruct} from '../engine/water/wgsl-function-source.mjs';
import {endpointPairCases} from './occupied-endpoint-fixture.mjs';
const button=document.querySelector('#run'),output=document.querySelector('#result');
button.onclick=async()=>{
  button.disabled=true;let device;const owned=[],errors=[];
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  try{
    const adapter=await navigator.gpu?.requestAdapter();assert(adapter,'WebGPU adapter unavailable');
    device=await adapter.requestDevice();device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const source=createOccupiedRayClipWGSL(),cases=endpointPairCases();
    const common=extractUniqueStruct(source,'OccupiedClipInterval')+['occupiedClipNormalOrZeroBits','occupiedClipNormalOrZero','occupiedClipStep','occupiedClipExpand'].map(n=>extractUniqueFunction(source,n)).join('\n');
    // Keep the original four evaluations as a separate GPU oracle.
    const code=common+createOccupiedIntervalWGSL()+`
fn originalHull(a:OccupiedClipInterval,b:OccupiedClipInterval,divide:bool)->OccupiedClipInterval{
  let bad=OccupiedClipInterval(0.0,0.0,0u);
  if(!occupiedIntervalAdmitted(a)||!occupiedIntervalAdmitted(b)){return bad;}
  if(divide&&b.lo<=0.0){return bad;}
  var lo=3.4028234663852886e38;var hi=-3.4028234663852886e38;
  let count=min(a.valid,1u)*4u;
  for(var k=0u;k<count;k++){
    let x=select(a.lo,a.hi,(k&2u)!=0u);let y=select(b.lo,b.hi,(k&1u)!=0u);
    var r=bad;if(divide){r=occupiedIntervalScalarDividePositive(x,y);}else{r=occupiedIntervalScalarMultiply(x,y);}
    if(r.valid==0u){return bad;}lo=min(lo,r.lo);hi=max(hi,r.hi);
  }
  return OccupiedClipInterval(lo,hi,1u);
}
struct Pair{a:vec4u,b:vec4u}
@group(0) @binding(0) var<storage,read> inputs:array<Pair>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4u>;
fn pack(v:OccupiedClipInterval)->vec4u{return vec4u(bitcast<u32>(v.lo),bitcast<u32>(v.hi),v.valid,0u);}
@compute @workgroup_size(64) fn compare(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&inputs)){return;}let p=inputs[i];
  let a=OccupiedClipInterval(bitcast<f32>(p.a.x),bitcast<f32>(p.a.y),p.a.z);
  let b=OccupiedClipInterval(bitcast<f32>(p.b.x),bitcast<f32>(p.b.y),p.b.z);
  results[i*4u]=pack(originalHull(a,b,false));results[i*4u+1u]=pack(occupiedIntervalEndpointHull(a,b,false));
  results[i*4u+2u]=pack(originalHull(a,b,true));results[i*4u+3u]=pack(occupiedIntervalEndpointHull(a,b,true));
}`;
    const make=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
    const input=make(cases.length*32,128|8),result=make(cases.length*64,128|4),read=make(cases.length*64,1|8);
    device.queue.writeBuffer(input,0,Uint32Array.from(cases.flat()));
    device.pushErrorScope('validation');const module=device.createShaderModule({code});
    const info=await module.getCompilationInfo();assert(!info.messages.some(m=>m.type==='error'),JSON.stringify(info.messages));
    const p=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'compare'}});
    const group=device.createBindGroup({layout:p.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:result}}]});
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(p);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(cases.length/64));pass.end();
    encoder.copyBufferToBuffer(result,0,read,0,result.size);device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();const validation=await device.popErrorScope();assert(!validation,validation?.message);
    await read.mapAsync(1);const words=new Uint32Array(read.getMappedRange().slice(0));read.unmap();
    let admitted=0,rejected=0;
    for(let i=0;i<cases.length;i++)for(let op=0;op<2;op++){
      const at=i*16+op*8;
      for(let lane=0;lane<3;lane++)assert(words[at+lane]===words[at+4+lane],`Mismatch case ${i} op ${op} lane ${lane}: ${words[at+lane]} != ${words[at+4+lane]}`);
      if(words[at+2])admitted++;else rejected++;
    }
    assert(admitted>100&&rejected>100,'Both accepted and invalid arithmetic must be exercised');
    assert(!errors.length,errors.join('\n'));output.textContent=JSON.stringify({passed:true,cases:cases.length,operations:cases.length*2,admitted,rejected,comparison:'original four-corner GPU vs unique-corner GPU bits',errors},null,2);
  }catch(error){output.textContent=JSON.stringify({passed:false,error:error.message,errors},null,2);}
  finally{if(device){await device.queue.onSubmittedWorkDone().catch(()=>{});for(const b of owned)b.destroy();device.destroy();}button.disabled=false;}
};

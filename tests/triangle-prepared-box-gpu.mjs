import {triangleLaunchIntervalSource} from '../engine/water/triangle-launch-interval.mjs';
import {extractUniqueFunction} from '../engine/water/wgsl-function-source.mjs';
import {preparedBoxCases,floatBits} from './triangle-prepared-box-fixture.mjs';
import {createTrianglePreparedBoxSource} from './triangle-prepared-box-candidate.mjs';
const button=document.querySelector('#run'),output=document.querySelector('#result');
button.onclick=async()=>{
  button.disabled=true;let device;const owned=[],errors=[];
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  try{
    const adapter=await navigator.gpu?.requestAdapter();assert(adapter,'WebGPU adapter unavailable');
    device=await adapter.requestDevice();device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const preparedSource=triangleLaunchIntervalSource+createTrianglePreparedBoxSource(triangleLaunchIntervalSource);
    const cases=preparedBoxCases(),candidate=extractUniqueFunction(preparedSource,'triangleIBoxPrepared');
    const flagMutant=candidate.replace('fn triangleIBoxPrepared(','fn boxWrongFlags(')
      .replace('(flags&2u)!=0u','(flags&2u)==1u').replace('(flags&4u)!=0u','(flags&4u)==1u');
    const orderMutant=candidate.replace('fn triangleIBoxPrepared(','fn boxWrongAdmissionOrder(')
      .replace('  var enter=0.0;','  if(any((ray.flags&vec3u(1u))==vec3u(0u))){return true;}\n  var enter=0.0;');
    assert(flagMutant.includes('(flags&2u)==1u')&&orderMutant.includes('if(any('),'Mutation seams');
    const code=preparedSource+flagMutant+orderMutant+`
struct Input { x:vec4u, y:vec4u, z:vec4u, direction:vec4u, lo:vec4u, hi:vec4u, params:vec4u }
@group(0) @binding(0) var<storage,read> inputs:array<Input>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4u>;
fn intervalFromWords(v:vec4u)->OccupiedClipInterval{return OccupiedClipInterval(bitcast<f32>(v.x),bitcast<f32>(v.y),v.z);}
@compute @workgroup_size(64) fn compare(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&inputs)){return;}let p=inputs[i];
  let origin=TriangleIntervalVector(intervalFromWords(p.x),intervalFromWords(p.y),intervalFromWords(p.z));
  let d=bitcast<vec3f>(p.direction.xyz);let lo=bitcast<vec3f>(p.lo.xyz);let hi=bitcast<vec3f>(p.hi.xyz);let tMax=bitcast<f32>(p.params.x);
  let ray=trianglePrepareBoxRay(origin,d);
  results[i]=vec4u(u32(triangleIBox(origin,d,lo,hi,tMax)),u32(triangleIBoxPrepared(ray,lo,hi,tMax)),
    u32(boxWrongFlags(ray,lo,hi,tMax)),u32(boxWrongAdmissionOrder(ray,lo,hi,tMax)));
}`;
    const make=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
    const input=make(cases.length*112,128|8),result=make(cases.length*16,128|4),read=make(cases.length*16,1|8);
    const packed=cases.flatMap(c=>[
      ...c.o.flatMap(o=>[floatBits(o[0]),floatBits(o[1]),o[2],0]),
      ...c.d.map(floatBits),0,...c.lo.map(floatBits),0,...c.hi.map(floatBits),0,floatBits(c.tMax),0,0,0]);
    device.queue.writeBuffer(input,0,Uint32Array.from(packed));
    device.pushErrorScope('validation');const module=device.createShaderModule({code});
    const info=await module.getCompilationInfo();assert(!info.messages.some(m=>m.type==='error'),JSON.stringify(info.messages));
    const pipeline=await device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint:'compare'}});
    const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:input}},{binding:1,resource:{buffer:result}}]});
    const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(cases.length/64));pass.end();
    encoder.copyBufferToBuffer(result,0,read,0,result.size);device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();const validation=await device.popErrorScope();assert(!validation,validation?.message);
    await read.mapAsync(1);const words=new Uint32Array(read.getMappedRange().slice(0));read.unmap();
    let flagsRejected=0,orderRejected=0,clear=0,overlap=0,independent=0;
    for(let i=0;i<cases.length;i++){
      const at=i*4,c=cases[i];assert(words[at]===words[at+1],`Box mismatch ${i}: ${JSON.stringify(c)}`);
      if(c.expected!==undefined){assert(words[at]===c.expected,`Independent axis order ${i}`);independent++;}
      if(words[at]!==words[at+2])flagsRejected++;
      if(words[at]!==words[at+3])orderRejected++;
      if(words[at])overlap++;else clear++;
    }
    assert(flagsRejected>100&&orderRejected>0&&clear>100&&overlap>100&&independent===2,'Coverage');
    assert(!errors.length,errors.join('\n'));
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code));
    const sourceSha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    output.textContent=JSON.stringify({passed:true,cases:cases.length,clear,overlap,independent,flagsRejected,orderRejected,sourceSha256,
      adapter:{vendor:adapter.info?.vendor,architecture:adapter.info?.architecture},comparison:'original/prepared box boolean equality; signed-zero/nonfinite/invalid-axis order controls',errors},null,2);
  }catch(error){output.textContent=JSON.stringify({passed:false,error:error.message,errors},null,2);}
  finally{if(device){await device.queue.onSubmittedWorkDone().catch(()=>{});for(const b of owned)b.destroy();device.destroy();}button.disabled=false;}
};

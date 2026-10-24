import {createOccupiedRayClipWGSL} from '../engine/water/occupied-ray-clip-source.mjs';
import {createOccupiedIntervalWGSL} from '../engine/water/occupied-interval-source.mjs';
import {occupiedMultiplyFastSource} from '../engine/water/occupied-multiply-fast-source.mjs';
import {extractUniqueFunction,extractUniqueStruct} from '../engine/water/wgsl-function-source.mjs';
import {multiplyFastCases,productEnclosure,floatBits,bitsFloat} from './occupied-multiply-fast-fixture.mjs';
const button=document.querySelector('#run'),output=document.querySelector('#result');
button.onclick=async()=>{
  button.disabled=true;let device;const owned=[],errors=[];
  const assert=(ok,message)=>{if(!ok)throw Error(message);};
  try{
    const adapter=await navigator.gpu?.requestAdapter();assert(adapter,'WebGPU adapter unavailable');
    device=await adapter.requestDevice();device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const cases=multiplyFastCases();
    assert(cases.length>8000&&cases.some(c=>c.fast)&&cases.some(c=>!c.fast),'Corpus size and domain mix');
    assert(cases.some(c=>c.a[0]>c.a[1])&&cases.some(c=>c.b[0]>c.b[1]),'Reversed intervals on both sides');
    assert(cases.some(c=>c.a[2]===0)&&cases.some(c=>c.b[2]===0),'Invalid validity on both sides');
    const clip=createOccupiedRayClipWGSL();
    const common=extractUniqueStruct(clip,'OccupiedClipInterval')
      +['occupiedClipNormalOrZeroBits','occupiedClipNormalOrZero','occupiedClipStep','occupiedClipExpand']
        .map(n=>extractUniqueFunction(clip,n)).join('\n');
    const intervalSource=createOccupiedIntervalWGSL();
    const includeFast=!intervalSource.includes('fn occupiedIntervalMultiplyFast(');
    const fastSource=includeFast?occupiedMultiplyFastSource:intervalSource;
    const candidate=extractUniqueFunction(fastSource,'occupiedIntervalMultiplyFast');
    const fallbackSeam=['return occupiedIntervalEndpointHull(a,b,false);','return occupiedIntervalEndpointHull(a, b, false);']
      .find(s=>candidate.includes(s));
    const productsSeam=['a.lo*b.lo,a.lo*b.hi,a.hi*b.lo,a.hi*b.hi','a.lo*b.lo, a.lo*b.hi, a.hi*b.lo, a.hi*b.hi','left.x*right.x,left.y*right.y,left.z*right.z,left.w*right.w']
      .find(s=>candidate.includes(s));
    assert(fallbackSeam,'Canonical hull fallback seam');
    assert(productsSeam,'All-four product seam');
    const noFallback=candidate.replace('fn occupiedIntervalMultiplyFast(','fn multiplyNoFallback(')
      .replace(fallbackSeam,'return OccupiedClipInterval(0.0,0.0,0u);');
    const dropped=productsSeam.replace(/a\.hi\*b\.hi/,'a.hi*b.lo').replace('left.w*right.w','left.w*right.z');
    const mutant=candidate.replace('fn occupiedIntervalMultiplyFast(','fn multiplyWrongExtrema(')
      .replace(productsSeam,dropped);
    assert(noFallback!==candidate&&mutant!==candidate&&dropped!==productsSeam,'Mutation seams');
    const code=common+intervalSource+(includeFast?occupiedMultiplyFastSource:'')+noFallback+mutant+`
struct Pair{a:vec4u,b:vec4u}
@group(0) @binding(0) var<storage,read> inputs:array<Pair>;
@group(0) @binding(1) var<storage,read_write> results:array<vec4u>;
fn pack(v:OccupiedClipInterval)->vec4u{return vec4u(bitcast<u32>(v.lo),bitcast<u32>(v.hi),v.valid,0u);}
@compute @workgroup_size(64) fn compare(@builtin(global_invocation_id) gid:vec3u){
  let i=gid.x;if(i>=arrayLength(&inputs)){return;}let p=inputs[i];
  let a=OccupiedClipInterval(bitcast<f32>(p.a.x),bitcast<f32>(p.a.y),p.a.z);
  let b=OccupiedClipInterval(bitcast<f32>(p.b.x),bitcast<f32>(p.b.y),p.b.z);
  results[i*4u]=pack(occupiedIntervalEndpointHull(a,b,false));
  results[i*4u+1u]=pack(occupiedIntervalMultiplyFast(a,b));
  results[i*4u+2u]=pack(multiplyNoFallback(a,b));
  results[i*4u+3u]=pack(multiplyWrongExtrema(a,b));
}`;
    const make=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
    const input=make(cases.length*32,128|8),result=make(cases.length*64,128|4),read=make(cases.length*64,1|8);
    device.queue.writeBuffer(input,0,Uint32Array.from(cases.flatMap(c=>[
      floatBits(c.a[0]),floatBits(c.a[1]),c.a[2],0,
      floatBits(c.b[0]),floatBits(c.b[1]),c.b[2],0])));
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
      if(c.fast){
        fast++;
        assert(words[at+6]===1,`Independent fast-domain validity ${i}`);
        for(let lane=0;lane<3;lane++)assert(words[at+lane]===words[at+8+lane],`Fast branch not exercised case ${i}`);
        if((c.a[0]===0&&c.a[1]===0)||(c.b[0]===0&&c.b[1]===0)){
          assert(words[at+4]===0&&words[at+5]===0,`Independent positive-zero identity ${i}`);
        }
        if(c.a[0]===c.a[1]&&c.b[0]===c.b[1]&&(Math.abs(c.a[0])===1||Math.abs(c.b[0])===1)){
          const expected=floatBits(c.a[0]*c.b[0]||0);
          assert(words[at+4]===expected&&words[at+5]===expected,`Independent exact unit identity ${i}`);
        }
      }else{
        fallback++;
        assert(words[at+10]===0,`Gate admitted unsupported case ${i}`);
      }
      if([0,1,2].some(lane=>words[at+lane]!==words[at+12+lane]))mutantRejected++;
      if(words[at+2]){
        const box=productEnclosure(c.a,c.b);
        assert(bitsFloat(words[at])<=box.lo,`Lower containment ${i}`);
        assert(bitsFloat(words[at+1])>=box.hi,`Upper containment ${i}`);
        contained++;
      }
    }
    assert(fast>8000&&fallback>100&&mutantRejected>100,'Coverage including rejected wrong-extrema control');
    assert(!errors.length,errors.join('\n'));
    output.textContent=JSON.stringify({passed:true,cases:cases.length,fast,fallback,mutantRejected,contained,
      comparison:'canonical endpoint hull vs multiply-fast bit equality; fast coverage; f64 enclosure',errors},null,2);
  }catch(error){output.textContent=JSON.stringify({passed:false,error:error.message,errors},null,2);}
  finally{if(device){await device.queue.onSubmittedWorkDone().catch(()=>{});for(const b of owned)b.destroy();device.destroy();}button.disabled=false;}
};

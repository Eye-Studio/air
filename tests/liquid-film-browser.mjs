import { createLiquidFilmGpu } from '../rhi/liquid-film-gpu.mjs';
import { createLiquidFilmSpec, sampleLiquidFilmReference } from '../engine/water/liquid-film.mjs';

const report={kind:'assigned-volume-film-gpu-v1',cases:[],errors:[],passed:false};
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
const assert=(ok,message)=>{if(!ok)throw Error(message);};
const query=(x,z)=>Float32Array.of(x,z,0,0);
const volume=Math.fround(.008**3),spec=createLiquidFilmSpec({footprintM:.016});
async function read(device,buffer){
  const target=device.createBuffer({size:buffer.size,usage:GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST});
  try{
    const e=device.createCommandEncoder();e.copyBufferToBuffer(buffer,0,target,0,buffer.size);
    device.queue.submit([e.finish()]);await target.mapAsync(GPUMapMode.READ);
    const bytes=target.getMappedRange().slice(0);target.unmap();return bytes;
  }finally{target.destroy();}
}
let device,owner;const owned=[];
try{
  const adapter=await navigator.gpu?.requestAdapter();assert(adapter,'WebGPU unavailable');
  device=await adapter.requestDevice();
  device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);show();});
  const response=await fetch('../shaders/compute/liquid-film.wgsl',{cache:'no-store'});assert(response.ok,'film WGSL missing');
  const source=await response.text();
  report.shaderHash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source.replaceAll('\r\n','\n'))))]
    .map(v=>v.toString(16).padStart(2,'0')).join('');
  const queryCapacity=128,depositCapacity=8192;
  owner=await createLiquidFilmGpu(device,source,{queryCapacity,depositCapacity});
  const allocate=size=>{const b=device.createBuffer({size,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});owned.push(b);return b;};
  const queries=allocate(queryCapacity*16),deposits=allocate(depositCapacity*16);
  const published=allocate(queryCapacity*16),frozen=allocate(queryCapacity*16);
  const distributed=new Float32Array(483*4);
  for(let i=0;i<483;i++)distributed.set([(i%23)*.009,Math.floor(i/23)*.009,volume,0],i*4);
  const fixtures=[
    {name:'single smooth footprint',q:Float32Array.of(0,0,0,0,.004,.003,0,0,.016,0,0,0,.02,0,0,0),d:Float32Array.of(0,0,volume,0)},
    {name:'overlapping volumes add',q:query(.002,.003),d:Float32Array.of(0,0,volume,0,0,0,2*volume,0)},
    {name:'translated frame',q:query(.5,.5),d:Float32Array.of(.5,.5,volume,0)},
    {name:'483 independently assigned deposits',q:Float32Array.of(.018,.018,0,0,.09,.09,0,0),d:distributed},
    {name:'empty volume preserves inactive output',q:query(0,0),d:new Float32Array()},
    {name:'negative unequal-volume slope cancellation',q:query(-.032,-.042),
      d:Float32Array.of(-.04,-.03,2e-6,0,-.031,-.034,1e-6,0)},
    {name:'inactive NaN tails ignored',q:query(0,0),d:Float32Array.of(0,0,volume,0),poison:true},
    {name:'active NaN query rollback',q:query(NaN,0),d:Float32Array.of(0,0,volume,0),reject:true},
    {name:'zero assigned volume rollback',q:query(0,0),d:Float32Array.of(0,0,0,0),reject:true},
    {name:'noncanonical query padding rollback',q:Float32Array.of(0,0,1,0),d:Float32Array.of(0,0,volume,0),reject:true},
    {name:'precision-unsafe query rollback',q:query(4096,0),d:Float32Array.of(0,0,volume,0),p:createLiquidFilmSpec({footprintM:.001}),reject:true},
    {name:'overflow thickness rollback',q:query(0,0),d:Float32Array.of(0,0,3e38,0),p:createLiquidFilmSpec({footprintM:1e-5}),reject:true},
    {name:'nonzero contribution underflow rollback',q:query(.99,0),d:Float32Array.of(0,0,2**-126,0),p:createLiquidFilmSpec({footprintM:1}),reject:true},
    {name:'minimum canonical radius',q:query(0,0),d:Float32Array.of(0,0,volume,0),p:createLiquidFilmSpec({footprintM:1e-5})},
    {name:'finite height without intermediate derivative overflow',q:query(0,0),d:Float32Array.of(0,0,1e20,0),p:createLiquidFilmSpec({footprintM:1e-5})},
    {name:'healthy after rejection',q:query(0,0),d:Float32Array.of(0,0,volume,0)},
  ];
  for(const f of fixtures){
    const q=new Float32Array(queryCapacity*4).fill(f.poison?NaN:0),d=new Float32Array(depositCapacity*4).fill(f.poison?NaN:0);
    q.set(f.q);d.set(f.d);
    const before=new Float32Array(queryCapacity*4).fill(7),fallback=new Float32Array(queryCapacity*4).fill(11);
    device.queue.writeBuffer(queries,0,q);device.queue.writeBuffer(deposits,0,d);
    device.queue.writeBuffer(published,0,before);device.queue.writeBuffer(frozen,0,fallback);
    const e=device.createCommandEncoder(),encoded=owner.encode(e,{queries,deposits,queryCount:f.q.length/4,
      depositCount:f.d.length/4,spec:f.p??spec,published,frozen});
    let status,actual;
    try{
      device.queue.submit([e.finish()]);status=new Uint32Array(await read(device,owner.status));
      actual=new Float32Array(await read(device,published));
    }finally{await device.queue.onSubmittedWorkDone();encoded.uniforms.forEach(b=>b.destroy());}
    let maxError=0;
    if(f.reject){assert(status[0]!==0,`${f.name}: rejection missing`);assert(actual.every((v,i)=>v===fallback[i]),`${f.name}: rollback mismatch`);}
    else{
      assert(status[0]===0&&status[1]===f.q.length/4&&status[2]===f.d.length/4&&status[3]===f.q.length/4,`${f.name}: count proof ${status}`);
      const oracle=sampleLiquidFilmReference(f.q,f.d,f.p??spec);
      for(let i=0;i<f.q.length;i++){
        const error=Math.abs(actual[i]-oracle.samples[i]);maxError=Math.max(maxError,error);
        assert(error<=2e-8+2e-5*Math.abs(oracle.samples[i]),`${f.name}: sample ${i} mismatch; actual=${actual[i]}, expected=${oracle.samples[i]}, error=${error}`);
      }
      assert(actual.slice(f.q.length).every(v=>v===7),`${f.name}: inactive publication changed`);
    }
    report.cases.push({name:f.name,status:[...status],maxError});show();
  }
  report.passed=report.errors.length===0;
}catch(error){report.errors.push(error.stack??String(error));}
finally{if(device)await device.queue.onSubmittedWorkDone().catch(()=>{});owner?.destroy();owned.forEach(b=>b.destroy());show();}

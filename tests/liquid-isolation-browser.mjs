import { assembleLiquidSparseSupport } from '../engine/water/liquid-sparse-source.mjs';
import { createLiquidSparseSupportGpu } from '../rhi/liquid-sparse-support-gpu.mjs';
import { createIsolatedComponentsGpu } from '../rhi/liquid-isolated-components-gpu.mjs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import { classifyIsolatedLiquidComponents } from '../engine/water/isolated-liquid-components.mjs';

const report={phase:'initializing',cases:[],errors:[]};
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
let device,planner,owner,stopped=null,intentional=false;
const buffers=[];
const fail=error=>{if(stopped)return;stopped=error;report.phase='failed';report.failure=error.message;show();device?.destroy();};
const alive=()=>{if(stopped)throw stopped;};
const watchdog=setTimeout(()=>fail(Error('GPU isolation exceeded 45 seconds')),45000);
try{
  const adapter=await navigator.gpu?.requestAdapter();alive();
  if(!adapter)throw Error('WebGPU unavailable');
  device=await adapter.requestDevice();alive();
  void device.lost.then(info=>{if(!intentional)fail(Error(`device lost: ${info.message}`));});
  device.addEventListener('uncapturederror',event=>{report.errors.push(event.error.message);fail(event.error);});
  report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  const sources=[];
  for(const path of ['liquid-sparse-support.wgsl','liquid-surface.wgsl','liquid-isolated-components.wgsl']){
    const response=await fetch(`../shaders/compute/${path}`,{cache:'no-store'});alive();
    if(!response.ok)throw Error(`shader HTTP ${response.status}`);
    sources.push(await response.text());alive();
  }
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(sources[2].replaceAll('\r\n','\n')));alive();
  report.shaderHash=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
  const geometry=createLiquidGeometricSpec();
  const options={geometry,pitch:.008,referenceCapacity:1024,tileCapacity:128};
  planner=await createLiquidSparseSupportGpu(device,assembleLiquidSparseSupport(sources[0],sources[1]),{
    ...options,supportRadius:geometry.influenceM});alive();
  owner=await createIsolatedComponentsGpu(device,sources[2],options);alive();
  const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});buffers.push(b);return b;};
  const positions=buffer(8192*16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
  const readback=buffer(owner.byteLength+16,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  async function run(points,poison=false,classifier=owner){
    const packed=new Float32Array(points.flatMap(p=>[...p,1]));
    if(packed.length)device.queue.writeBuffer(positions,0,packed);
    const encoder=device.createCommandEncoder();
    const planJob=planner.encode(encoder,{positions,count:points.length});
    if(poison==='coverage'){
      const packet=new Uint32Array((8+options.tileCapacity*4+options.referenceCapacity));
      const metrics=new Uint32Array(new Float32Array([options.pitch,geometry.influenceM]).buffer);
      packet.set([1,2,3,points.length,metrics[0],metrics[1],8,0]);
      packet.set([0,0,0,0,15,0,0,1],8);
      packet.set([0,1,2],8+options.tileCapacity*4);
      const bad=buffer(packet.byteLength,GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      const status=buffer(16,GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(bad,0,packet);
      device.queue.writeBuffer(status,0,new Uint32Array([0,2,3,points.length]));
      encoder.copyBufferToBuffer(bad,0,planner.plan,0,packet.byteLength);
      encoder.copyBufferToBuffer(status,0,planner.status,0,16);
    }else if(poison){
      const bad=buffer(16,GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST);
      device.queue.writeBuffer(bad,0,new Uint32Array([1,0,0,0]));
      encoder.copyBufferToBuffer(bad,0,planner.status,0,16);
    }
    const result=classifier.encode(encoder,{positions,plan:planner.plan,planStatus:planner.status,
      planParameters:planner.parameters,count:points.length});
    encoder.copyBufferToBuffer(classifier.publication,0,readback,0,classifier.byteLength);
    encoder.copyBufferToBuffer(classifier.status,0,readback,classifier.byteLength,16);
    device.queue.submit([encoder.finish()]);
    await device.queue.onSubmittedWorkDone();alive();
    for(const uniform of [...planJob.uniforms,...result.uniforms])uniform.destroy();
    await readback.mapAsync(GPUMapMode.READ);alive();
    const bytes=new Uint8Array(readback.getMappedRange()).slice();readback.unmap();
    return {packed,publication:bytes.slice(0,owner.byteLength),
      status:new Uint32Array(bytes.buffer.slice(owner.byteLength))};
  }
  const s=Math.max(2*geometry.influenceM,geometry.influenceM+2*geometry.radiusM);
  const fixtures=[[],[[.025,.025,.025]],[[0,0,0],[s*.99,0,0]],[[0,0,0],[s*1.01,0,0]],
    [[.02,.02,.02],[.03,.02,.02],[.06,.02,.02]],
    [[-.1,0,0],[.1,0,0]],[[4095.2,2,-3],[4095.21,2,-3],[4095.5,2,-3]]];
  let last;
  for(const points of fixtures){
    const result=await run(points);alive();
    if(result.status[0]!==0)throw Error(`classification rejected: ${result.status}`);
    const words=new Uint32Array(result.publication.buffer),floats=new Float32Array(result.publication.buffer);
    const expected=classifyIsolatedLiquidComponents(result.packed,geometry),actual=[];
    for(let i=0;i<points.length;i++){
      if(floats[(i+2)*4+3]===1)actual.push(i);
      for(let axis=0;axis<3;axis++)if(floats[(i+2)*4+axis]!==result.packed[i*4+axis])throw Error('position mismatch');
    }
    if(words[0]!==1||words[1]!==points.length||words[2]!==actual.length
      ||JSON.stringify(actual)!==JSON.stringify(expected))throw Error(`isolation mismatch ${actual} != ${expected}`);
    report.cases.push({count:points.length,eligible:actual,status:[...result.status]});
    last=result.publication;
  }
  const rejected=await run([[1,1,1]],true);alive();
  if(rejected.status[0]===0||last.some((byte,i)=>byte!==rejected.publication[i]))throw Error('failed publication did not preserve entire frozen snapshot');
  const malformed=await run([[.02,.02,.02],[.021,.02,.02],[1,.02,.02]],'coverage');alive();
  if(malformed.status[0]===0||last.some((byte,i)=>byte!==malformed.publication[i]))throw Error('malformed spatial coverage published false isolation');
  const limited=await createIsolatedComponentsGpu(device,sources[2],{...options,maxVisits:1});alive();
  try{
    const seed=device.createCommandEncoder();
    seed.copyBufferToBuffer(owner.publication,0,limited.publication,0,owner.byteLength);
    device.queue.submit([seed.finish()]);
    const exhausted=await run([[.02,.02,.02],[.03,.02,.02],[.06,.02,.02]],false,limited);alive();
    if(exhausted.status[0]===0||last.some((byte,i)=>byte!==exhausted.publication[i]))throw Error('budget exhaustion published partial components');
  }finally{limited.destroy();}
  report.rollback=true;report.malformedCoverageRejected=true;report.budgetRollback=true;report.phase='passed';show();
}catch(error){fail(error);}
finally{
  clearTimeout(watchdog);intentional=true;
  if(device&&!stopped)await device.queue.onSubmittedWorkDone();
  owner?.destroy();planner?.destroy();for(const b of buffers)b.destroy();device?.destroy();
}

import { assembleLiquidSparseSupport } from '../engine/water/liquid-sparse-source.mjs';
import { assembleLiquidSparseGeometric } from '../engine/water/liquid-sparse-geometric-source.mjs';
import { createLiquidSparseSurfaceGpu } from '../rhi/liquid-sparse-surface-gpu.mjs';
import { createJointLiquidPublicationGpu } from '../rhi/liquid-joint-publication-gpu.mjs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import { createMassCapDrop,massCapVolume } from '../engine/water/mass-cap-drop.mjs';

const report={phase:'initializing',errors:[],cases:[]};
const show=()=>{document.querySelector('#results').textContent=JSON.stringify(report,null,2);};
let device,surface,secondary,stopped=null,intentional=false;
const owned=[];
const analytic=new URL(location.href).searchParams.get('caps')==='1';report.analytic=analytic;
const fail=e=>{if(stopped)return;stopped=e;report.phase='failed';report.failure=e.message;show();device?.destroy();};
const alive=()=>{if(stopped)throw stopped;};
const timer=setTimeout(()=>fail(Error('joint publication timed out')),45000);
try{
  const adapter=await navigator.gpu?.requestAdapter();alive();if(!adapter)throw Error('WebGPU unavailable');
  device=await adapter.requestDevice();alive();
  void device.lost.then(info=>{if(!intentional)fail(Error(info.message));});
  device.addEventListener('uncapturederror',event=>{report.errors.push(event.error.message);fail(event.error);});
  const raw={};
  for(const name of ['liquid-sparse-support','liquid-surface','liquid-sparse-geometric',
    'liquid-geometric-field','liquid-isolated-components','liquid-joint-publication',
    ...(analytic?['liquid-component-tags','liquid-mass-cap','liquid-component-caps']:[])]){
    const r=await fetch(`../shaders/compute/${name}.wgsl`,{cache:'no-store'});alive();
    if(!r.ok)throw Error(`shader HTTP ${r.status}`);raw[name]=await r.text();alive();
  }
  const options={pitch:.008,tileCells:8,tileCapacity:128,nodeCapacity:65536,referenceCapacity:1024,
    geometry:createLiquidGeometricSpec(),isolatedComponents:true,
    ...(analytic?{excludeIsolatedComponents:true,analyticCaps:true,floorY:0}: {})};
  const sources={topology:assembleLiquidSparseSupport(raw['liquid-sparse-support'],raw['liquid-surface']),
    geometric:assembleLiquidSparseGeometric(raw['liquid-sparse-geometric'],raw['liquid-geometric-field']),
    isolation:raw['liquid-isolated-components'],joint:raw['liquid-joint-publication'],
    ...(analytic?{tags:raw['liquid-component-tags'],caps:raw['liquid-mass-cap']+'\n'+raw['liquid-component-caps']}: {})};
  surface=await createLiquidSparseSurfaceGpu(device,sources,options);alive();
  const buffer=(size,usage)=>{const b=device.createBuffer({size,usage});owned.push(b);return b;};
  const positions=buffer(48,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
  const vessel=buffer(48,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
  const fieldBytes=surface.field.size,componentBytes=surface.components.size;
  const readback=buffer(fieldBytes+componentBytes+32,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  const points=new Float32Array([.02,.02,.02,1,.03,.02,.02,1,.06,.02,.02,1]);
  async function snapshot(owner){
    const e=device.createCommandEncoder();
    e.copyBufferToBuffer(owner.field,0,readback,0,fieldBytes);
    e.copyBufferToBuffer(owner.components,0,readback,fieldBytes,componentBytes);
    e.copyBufferToBuffer(owner.status,0,readback,fieldBytes+componentBytes,32);
    device.queue.submit([e.finish()]);await readback.mapAsync(GPUMapMode.READ);alive();
    const bytes=new Uint8Array(readback.getMappedRange()).slice();readback.unmap();
    return {bytes,status:new Uint32Array(bytes.buffer,fieldBytes+componentBytes,8),
      field:new Uint32Array(bytes.buffer,0,fieldBytes/4),components:new Uint32Array(bytes.buffer,fieldBytes,componentBytes/4)};
  }
  let last;
  for(const time of [1,2]){
    device.queue.writeBuffer(positions,0,points);
    device.queue.writeBuffer(vessel,0,new Float32Array([0,0,0,0,0,0,0,1,time,0,0,0]));
    await surface.reconstruct(positions,3,vessel).completion;alive();
    last=await snapshot(surface);
    const fieldFloats=new Float32Array(last.field.buffer,0,fieldBytes/4);
    if(last.field[0]!==3||last.field[3]!==3||last.components[0]!== (analytic?2:1)||last.components[1]!==3
      ||last.components[2]!==1||last.status[4]!==0||last.status[5]!==time||fieldFloats[24]!==time)throw Error('coherent publication mismatch');
    report.cases.push({time,revision:last.status[5],tiles:last.field[1],isolated:last.components[2]});
    if(analytic){
      const values=new Float32Array(last.components.buffer,last.components.byteOffset,last.components.length);
      let isolated=0;
      for(let i=0;i<3;i++){
        const radius=values[(i+2)*4+3];if(radius===0)continue;isolated++;
        const drop=createMassCapDrop({center:[...points.slice(i*4,i*4+3)],floorY:0,volumeM3:options.geometry.particleVolumeM3});
        if(Math.abs(massCapVolume(radius,drop.height)/drop.targetVolumeM3-1)>2e-5)throw Error('joint cap volume mismatch');
      }
      if(isolated!==1)throw Error('joint cap count mismatch');
    }
  }
  if(analytic)points[9]=-.001;else points[3]=0;
  device.queue.writeBuffer(positions,0,points);
  device.queue.writeBuffer(vessel,0,new Float32Array([0,0,0,0,0,0,0,1,3,0,0,0]));
  await surface.reconstruct(positions,3,vessel).completion;alive();
  const failed=await snapshot(surface);
  const acceptedBytes=fieldBytes+componentBytes;
  if(failed.status[4]!==1||failed.status[5]!==2||last.bytes.subarray(0,acceptedBytes).some((v,i)=>v!==failed.bytes[i])
    ||last.status.subarray(0,4).some((v,i)=>v!==failed.status[i]))throw Error('reconstruction failure changed accepted pair/pose/certificate');
  report.reconstructionRollback=true;

  // Test each producer rejection independently, using an actually reconstructed pair.
  secondary=await createJointLiquidPublicationGpu(device,sources.joint,{...options,
    ...(analytic?{capParameters:{floorY:0,volumeM3:options.geometry.particleVolumeM3,
      freeRadiusM:options.geometry.radiusM,influenceM:options.geometry.influenceM}}:{})});alive();
  const componentStatus=buffer(16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
  const fieldStatus=buffer(16,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
  async function publish(revision,fieldError=0,componentError=0){
    device.queue.writeBuffer(fieldStatus,0,new Uint32Array([fieldError,...last.status.slice(1,4)]));
    device.queue.writeBuffer(componentStatus,0,new Uint32Array([componentError,3,0,1]));
    const e=device.createCommandEncoder();
    const r=secondary.encode(e,{field:surface.field,components:surface.components,fieldStatus,componentStatus,count:3,revision});
    device.queue.submit([e.finish()]);await device.queue.onSubmittedWorkDone();alive();
    for(const u of r.uniforms)u.destroy();
    return snapshot(secondary);
  }
  const seed=await publish(1);
  if(seed.status[4]!==0)throw Error('secondary seed rejected');
  for(const [fieldError,componentError] of [[1,0],[0,1]]){
    const result=await publish(2,fieldError,componentError);
    if(result.status[4]!==1||result.status[5]!==1||seed.bytes.subarray(0,acceptedBytes).some((v,i)=>v!==result.bytes[i]))throw Error('one-sided producer failure mixed geometry');
  }
  report.independentProducerRollback=true;
  if(analytic){
    const damaged=buffer(componentBytes,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
    const values=new Float32Array(last.components.buffer,last.components.byteOffset,last.components.length).slice();
    const seedBytes=seed.bytes.subarray(0,acceptedBytes);
    for(const [label,alter] of [['wrong radius',v=>v[19]*=2],['missing cap',v=>v[19]=0],
      ['nonzero inactive tail',v=>v[20]=1],['wrong cap floor',v=>v[4]=1]]){
      const packet=values.slice();alter(packet);device.queue.writeBuffer(damaged,0,packet);
      device.queue.writeBuffer(fieldStatus,0,last.status.slice(0,4));
      device.queue.writeBuffer(componentStatus,0,new Uint32Array([0,3,0,1]));
      const e=device.createCommandEncoder(),r=secondary.encode(e,{field:surface.field,components:damaged,
        fieldStatus,componentStatus,count:3,revision:3});device.queue.submit([e.finish()]);
      await device.queue.onSubmittedWorkDone();alive();r.uniforms.forEach(u=>u.destroy());
      const result=await snapshot(secondary);
      if(result.status[4]!==1||result.status[5]!==1||seedBytes.some((v,i)=>v!==result.bytes[i]))throw Error(`${label}: corrupt cap changed accepted pair`);
      report.cases.push({label,rejected:true});
    }
    report.capFailureRollback=true;
  }
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(sources.joint.replaceAll('\r\n','\n')));alive();
  report.shaderHash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  report.phase='passed';show();
}catch(e){fail(e);}
finally{
  clearTimeout(timer);intentional=true;
  if(device&&!stopped)await device.queue.onSubmittedWorkDone();
  secondary?.destroy();await surface?.dispose();for(const b of owned)b.destroy();device?.destroy();
}

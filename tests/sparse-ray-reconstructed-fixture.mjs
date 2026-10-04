import { assembleLiquidSparseSupport } from '../engine/water/liquid-sparse-source.mjs';
import { assembleLiquidSparseGeometric } from '../engine/water/liquid-sparse-geometric-source.mjs';
import { createLiquidGeometricSpec } from '../engine/water/geometric-field.mjs';
import { createLiquidSparseSupportGpu } from '../rhi/liquid-sparse-support-gpu.mjs';
import { createSparseGeometricGpu } from '../rhi/liquid-sparse-geometric-gpu.mjs';
import { decodeSparsePublication } from '../engine/water/sparse-publication.mjs';
import { intersectSparseLiquidRay } from '../engine/water/sparse-liquid-ray-reference.mjs';
import { sampleSparseFixture } from './sparse-ray-fixtures.mjs';

/** The reader consumes the actual GPU-published buffer, not a CPU re-upload. */
export async function createReconstructedSparseRayFixture(device) {
  const load=async name=>{
    const r=await fetch(`../shaders/compute/${name}.wgsl`,{cache:'no-store'});
    if(!r.ok)throw Error(`${name}: HTTP ${r.status}`);
    return r.text();
  };
  const topologySource=assembleLiquidSparseSupport(await load('liquid-sparse-support'),await load('liquid-surface'));
  const geometricSource=assembleLiquidSparseGeometric(await load('liquid-sparse-geometric'),await load('liquid-geometric-field'));
  const options={referenceCapacity:1024,tileCapacity:128,nodeCapacity:32768,pitch:.008,tileCells:8,
    geometry:createLiquidGeometricSpec({influenceM:.016,particleVolumeM3:.008**3})};
  const owned=[],uniforms=[];let topology,field;
  const dispose=()=>{
    uniforms.forEach(b=>b.destroy());owned.forEach(b=>b.destroy());field?.destroy();topology?.destroy();
  };
  try {
    topology=await createLiquidSparseSupportGpu(device,topologySource,{...options,supportRadius:options.geometry.influenceM});
    field=await createSparseGeometricGpu(device,geometricSource,options);
    const make=(data,usage)=>{
      const b=device.createBuffer({size:data.byteLength,usage,mappedAtCreation:true});owned.push(b);
      new Uint8Array(b.getMappedRange()).set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));
      b.unmap();return b;
    };
    const positions=make(new Float32Array([0,0,0,1,.005,.002,-.003,1]),GPUBufferUsage.STORAGE);
    const vessel=make(new Float32Array([0,0,0,0,0,0,0,1,0,0,0,0]),GPUBufferUsage.STORAGE);
    const readback=device.createBuffer({size:field.byteLength+16,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});owned.push(readback);
    const encoder=device.createCommandEncoder();
    const plan=topology.encode(encoder,{positions,count:2});uniforms.push(...plan.uniforms);
    const result=field.encode(encoder,{positions,plan:plan.plan,planStatus:plan.status,
      planParameters:topology.parameters,vessel,count:2});uniforms.push(...result.uniforms);
    encoder.copyBufferToBuffer(field.field,0,readback,0,field.byteLength);
    encoder.copyBufferToBuffer(field.status,0,readback,field.byteLength,16);
    device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);
    let all;
    try{all=new Uint32Array(readback.getMappedRange().slice(0));}finally{readback.unmap();}
    const words=all.slice(0,field.byteLength/4),status=all.slice(field.byteLength/4);
    const publication=decodeSparsePublication(words,status);
    const rays=[
      {origin:[-.03,0,0],direction:[1,0,0]},
      {origin:[.03,0,0],direction:[-1,0,0]},
      {origin:[0,-.03,0],direction:[0,1,0]},
      {origin:[0,0,-.03],direction:[0,0,1]},
      {origin:[-.03,.03,0],direction:[1,0,0]},
    ].map(r=>({...r,origin:r.origin.map(Math.fround),tMin:0,tMax:Math.fround(.1)}));
    const fixture={name:'gpu-reconstructed-pair',words,status,rays,fieldBuffer:field.field,dispose,
      tiles:publication.tileCount,nodes:publication.nodeCount,
      expected:rays.map(r=>intersectSparseLiquidRay(words,{status,...r})),
      samples:rays.map(r=>sampleSparseFixture({words,status},r.origin))};
    if(fixture.expected.some(e=>!e.valid)||!fixture.expected.some(e=>e.hit))throw Error(`GPU reconstruction oracle inconclusive: ${JSON.stringify(fixture.expected)}`);
    return fixture;
  }catch(error){await device.queue.onSubmittedWorkDone();dispose();throw error;}
}

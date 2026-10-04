import {decodeGlassOpticalSnapshot} from '../engine/water/optical-snapshot.mjs';
import {countGlassOpticalDiagnostics} from '../engine/water/optical-diagnostics.mjs';
import {createGlassLiquidView} from '../rhi/glass-liquid-view.mjs';
const output=document.getElementById('results'),canvas=document.getElementById('image');
const report={phase:'loading',errors:[]};let device,renderer,target,readback;const owned=[];
const hash=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),n=>n.toString(16).padStart(2,'0')).join('');
try{
  const fixture=new URLSearchParams(location.search).get('fixture');
  if(!/^[a-f0-9]{64}$/.test(fixture??''))throw Error('exact local snapshot SHA required');
  const response=await fetch(`../.air-agents/optical-snapshots/${fixture}.bin`,{cache:'no-store'});
  if(!response.ok)throw Error(`snapshot HTTP ${response.status}`);
  const bytes=new Uint8Array(await response.arrayBuffer());if(await hash(bytes)!==fixture)throw Error('snapshot hash mismatch');
  const {header,buffers}=decodeGlassOpticalSnapshot(bytes);
  if(await hash(new TextEncoder().encode(header.shader))!==header.shaderHash)throw Error('shader hash mismatch');
  report.fixture=fixture;report.frame=header.frame;report.shaderHash=header.shaderHash;
  const adapter=await navigator.gpu?.requestAdapter();if(!adapter)throw Error('WebGPU unavailable');
  const profile=adapter.features.has('timestamp-query');
  device=await adapter.requestDevice({requiredFeatures:profile?['timestamp-query']:[]});
  device.addEventListener('uncapturederror',e=>report.errors.push(e.error.message));
  report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  const gpu={};for(const name of ['field','components','status']){
    gpu[name]=device.createBuffer({size:buffers[name].byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST});
    owned.push(gpu[name]);device.queue.writeBuffer(gpu[name],0,buffers[name]);
  }
  report.phase='pipeline';output.textContent=JSON.stringify(report,null,2);
  renderer=await createGlassLiquidView(device,gpu.field,header.shader,'rgba8unorm',{
    surfaceModel:'sparse-geometric',status:gpu.status,components:gpu.components,analyticCaps:true,profileGpu:profile});
  const [width,height]=header.resolution;canvas.width=width;canvas.height=height;
  const bytesPerRow=Math.ceil(width*4/256)*256;
  target=device.createTexture({size:[width,height],format:'rgba8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
  readback=device.createBuffer({size:bytesPerRow*height,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  report.renders=[];
  for(let i=0;i<2;i++){
    const rendered=renderer.draw(target.createView(),new Float32Array(header.camera));await rendered.completion;
    const encoder=device.createCommandEncoder();encoder.copyTextureToBuffer({texture:target},{buffer:readback,bytesPerRow},[width,height]);
    device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);
    const image=new ImageData(width,height);
    try{const mapped=new Uint8Array(readback.getMappedRange());for(let y=0;y<height;y++)image.data.set(mapped.subarray(y*bytesPerRow,y*bytesPerRow+width*4),y*width*4);}finally{readback.unmap();}
    canvas.getContext('2d').putImageData(image,0,0);
    const diagnostics=countGlassOpticalDiagnostics(image.data);
    report.renders.push({...diagnostics,gpuMs:await rendered.measurement,pixelHash:await hash(image.data)});
    if(JSON.stringify(diagnostics.diagnostics)!==JSON.stringify(header.optical.diagnostics)
      ||JSON.stringify(diagnostics.samples)!==JSON.stringify(header.optical.samples))throw Error('frozen diagnostic mismatch');
  }
  if(report.renders[0].pixelHash!==report.renders[1].pixelHash)throw Error('frozen renders differ');
  report.phase=report.errors.length?'failed':'reproduced';
  report.scope='Exact failing rendered state reproduced twice; NOT corrected optics or gameplay FPS';
}catch(error){report.phase='failed';report.failure=error.message;}
finally{
  await renderer?.dispose().catch(e=>report.errors.push(e.message));target?.destroy();readback?.destroy();
  for(const buffer of owned)buffer.destroy();device?.destroy();output.textContent=JSON.stringify(report,null,2);
}

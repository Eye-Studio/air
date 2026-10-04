import {decodeGlassOpticalSnapshot} from '../engine/water/optical-snapshot.mjs';
import {countGlassOpticalDiagnostics} from '../engine/water/optical-diagnostics.mjs';
import {createGlassLiquidView} from '../rhi/glass-liquid-view.mjs';
import {createGlassOpticalTraceView} from './glass-optical-trace-adapter.mjs';
import {createMassCapSideWGSL} from '../engine/water/mass-cap-side-source.mjs';
import {createComponentCapViewSource} from '../engine/water/component-cap-view-source.mjs';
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
  const candidate=new URLSearchParams(location.search).get('current')==='1';
  let source=header.shader;
  if(candidate){
    const sources=[];for(const name of ['liquid-mass-cap','liquid-mass-cap-ray']){
      const response=await fetch(`../shaders/compute/${name}.wgsl`,{cache:'no-store'});
      if(!response.ok)throw Error(`cap library HTTP ${response.status}`);sources.push(await response.text());
    }
    const capReaderSource=sources.join('\n')+'\n'+createMassCapSideWGSL()+'\n'+createComponentCapViewSource();
    const floorY=new DataView(buffers.components.buffer,buffers.components.byteOffset,buffers.components.byteLength).getFloat32(16,true);
    source=window.EngineShaderChunks.webgpuRay.createGlassLiquidViewWGSL({floorY,surfaceModel:'sparse-geometric',analyticCaps:true,capReaderSource});
    report.candidateShaderHash=await hash(new TextEncoder().encode(source));
  }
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
  const traceParameter=new URLSearchParams(location.search).get('trace');
  const referencePixelHash=new URLSearchParams(location.search).get('imageHash');
  if(traceParameter!==null){
    if(candidate)throw Error('trace compares captured source only; validate candidate separately');
    if(!/^(0|[1-9][0-9]*)$/.test(traceParameter)||!/^[a-f0-9]{64}$/.test(referencePixelHash??''))throw Error('trace requires integer pixel and original image hash');
    const {createGlassOpticalTraceSource}=await import('../engine/water/optical-trace-source.mjs');
    const instrumented=createGlassOpticalTraceSource(header.shader,{pixelIndex:Number(traceParameter),width:header.resolution[0],height:header.resolution[1]});
    report.tracePixel=Number(traceParameter);report.traceSites=instrumented.sites;
    report.capTraceSites=instrumented.capSites;
    report.instrumentedShaderHash=await hash(new TextEncoder().encode(instrumented.source));
    renderer=await createGlassOpticalTraceView(device,gpu,instrumented.source);
  }else{
    renderer=await createGlassLiquidView(device,gpu.field,source,'rgba8unorm',{
      surfaceModel:'sparse-geometric',status:gpu.status,components:gpu.components,analyticCaps:true,profileGpu:profile});
  }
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
    if(traceParameter!==null){
      if(report.renders.at(-1).pixelHash!==referencePixelHash)throw Error('trace instrumentation changed frozen image');
      const rawTrace=await renderer.readTrace(),records=Array.from(rawTrace);
      const traceHash=await hash(new Uint8Array(rawTrace.buffer,rawTrace.byteOffset,rawTrace.byteLength));
      report.renders.at(-1).traceHash=traceHash;
      if(i>0&&report.renders[0].traceHash!==traceHash)throw Error('frozen traces differ');
      report.traceHeader=records.slice(0,16);report.traceEvents=[];
      for(let n=0;n<Math.min(records[0],63);n++)report.traceEvents.push(records.slice(16+32*n,16+32*(n+1)));
      report.tracePolynomial=records.slice(8,16);report.traceCell=records.slice(508*4);
    }
    if(!candidate&&(JSON.stringify(diagnostics.diagnostics)!==JSON.stringify(header.optical.diagnostics)
      ||JSON.stringify(diagnostics.samples)!==JSON.stringify(header.optical.samples)))throw Error('frozen diagnostic mismatch');
  }
  if(report.renders[0].pixelHash!==report.renders[1].pixelHash)throw Error('frozen renders differ');
  report.phase=report.errors.length?'failed':'reproduced';
  report.scope='Exact failing rendered state reproduced twice; NOT corrected optics or gameplay FPS';
  if(candidate){
    report.phase=report.errors.length||report.renders.some(r=>r.invalidPixels||r.exhaustedPixels)?'candidate-failed':'candidate-passed';
    report.scope='Current shader on one frozen render state; NOT full pour, puddle, volume or gameplay FPS acceptance';
  }
}catch(error){report.phase='failed';report.failure=error.message;}
finally{
  await renderer?.dispose().catch(e=>report.errors.push(e.message));target?.destroy();readback?.destroy();
  for(const buffer of owned)buffer.destroy();device?.destroy();output.textContent=JSON.stringify(report,null,2);
}

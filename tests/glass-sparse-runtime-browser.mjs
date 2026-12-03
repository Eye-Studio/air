import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { prepareGlassControlFrame } from '../engine/game/glass-control-frame.mjs';
import { packGlassViewCamera } from '../engine/game/glass-view-camera.mjs';
import { createGlassLiquidRuntime } from '../rhi/glass-liquid-runtime.mjs';
import { createGlassLiquidView } from '../rhi/glass-liquid-view.mjs';
import { createComponentCapViewSource } from '../engine/water/component-cap-view-source.mjs';
import {countGlassOpticalDiagnostics} from '../engine/water/optical-diagnostics.mjs';
import {glassInspectionTarget} from '../engine/game/glass-inspection-target.mjs';
import {createMassCapSideWGSL} from '../engine/water/mass-cap-side-source.mjs';
import {encodeGlassOpticalSnapshot} from '../engine/water/optical-snapshot.mjs';
import { SPARSE_GLASS_FEEDBACK_BYTES,SPARSE_GLASS_FEEDBACK_OFFSETS as offsets,decodeSparseGlassGpuFeedback } from '../engine/game/glass-sparse-feedback.mjs';
import { witnessCommittedSparseFloor } from './glass-sparse-floor-witness.mjs';
import {
  renderCommittedSparseFloorViews,
  readCommittedSparsePublication,
  SPARSE_FLOOR_VIEW_SCOPE,
  compositeFloorViewSideBySide,
} from './glass-sparse-floor-view.mjs';

const output=document.getElementById('results'),canvas=document.getElementById('image');
const report={phase:'initializing',checkpoints:[],errors:[]};
const show=()=>{output.textContent=JSON.stringify(report,null,2);};
let device,runtime,renderer,baselineRenderer,readback,jointReadback,target,pixels,opticalSource;
try {
  const dimensions=glassInspectionTarget(new URLSearchParams(location.search).get('size'));
  const resolution=[dimensions.width,dimensions.height];report.resolution=resolution;
  canvas.width=dimensions.width;canvas.height=dimensions.height;
  const adapter=await navigator.gpu?.requestAdapter();if(!adapter)throw Error('WebGPU unavailable');
  const profile=adapter.features.has('timestamp-query');
  device=await adapter.requestDevice({requiredFeatures:profile?['timestamp-query']:[]});
  device.addEventListener('uncapturederror',e=>{report.errors.push(e.error.message);show();});
  report.adapter={vendor:adapter.info.vendor,architecture:adapter.info.architecture};
  const names={contact:'liquid-glass-contact',motion:'liquid-motion',density:'liquid-density',frame:'liquid-frame',root:'liquid-root',
    surface:'liquid-surface',energy:'liquid-surface-energy',kick:'liquid-capillary-kick',
    sparseSupport:'liquid-sparse-support',sparseGeometric:'liquid-sparse-geometric',geometricField:'liquid-geometric-field'};
  const analytic=new URLSearchParams(location.search).get('caps')==='1';
  const exclude=new URLSearchParams(location.search).get('exclude')==='1'||analytic;
  const coupled=new URLSearchParams(location.search).get('joint')==='1'||exclude;
  if(exclude&&!analytic&&new URLSearchParams(location.search).get('optics')==='1')throw Error('excluded components require an analytic optical consumer; do not render holes');
  if(coupled){names.isolation='liquid-isolated-components';names.joint='liquid-joint-publication';}
  if(exclude)names.tags='liquid-component-tags';
  if(analytic){names.massCap='liquid-mass-cap';names.capCandidate='liquid-component-caps';names.capRay='liquid-mass-cap-ray';}
  const sources={};for(const [name,file] of Object.entries(names)){
    const r=await fetch(`../shaders/compute/${file}.wgsl`,{cache:'no-store'});if(!r.ok)throw Error(`${file}: HTTP ${r.status}`);
    sources[name]=await r.text();
  }
  if(analytic)sources.caps=sources.massCap+'\n'+sources.capCandidate;
  const scene=createGlassLiquidScene({surfaceTension:true});
  runtime=await createGlassLiquidRuntime(device,scene,sources,{surfaceModel:'sparse-geometric',sparsePrototype:true,
    isolatedComponents:coupled,excludeIsolatedComponents:exclude,analyticCaps:analytic});
  await runtime.initialized;
  readback=device.createBuffer({size:SPARSE_GLASS_FEEDBACK_BYTES,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  if(coupled)jointReadback=device.createBuffer({size:80,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  const feedback=async simulation=>{
    const encoder=device.createCommandEncoder();
    encoder.copyBufferToBuffer(runtime.renderData.field,0,readback,offsets.header,64);
    encoder.copyBufferToBuffer(runtime.renderData.field,64,readback,offsets.pose,48);
    if(simulation)encoder.copyBufferToBuffer(simulation.status,0,readback,offsets.root,4);
    encoder.copyBufferToBuffer(runtime.renderData.status,0,readback,offsets.surface,16);
    if(coupled){
      encoder.copyBufferToBuffer(runtime.renderData.status,0,jointReadback,0,32);
      encoder.copyBufferToBuffer(runtime.renderData.components,0,jointReadback,32,32);
      encoder.copyBufferToBuffer(runtime.renderData.field,0,jointReadback,64,16);
    }
    device.queue.submit([encoder.finish()]);await readback.mapAsync(GPUMapMode.READ);
    let decoded;
    try{decoded=decodeSparseGlassGpuFeedback(readback.getMappedRange(),runtime.renderData.feedbackOptions);}finally{readback.unmap();}
    if(coupled){
      await jointReadback.mapAsync(GPUMapMode.READ);
      try{
        const words=new Uint32Array(jointReadback.getMappedRange());
        if(words[4]!==0||words[7]!==1||words[8]!== (analytic?2:1)||words[9]!==words[19]
          ||words[10]!==words[6])throw Error('joint runtime rejected or mixed publication');
        decoded={...decoded,jointRevision:words[5],isolatedCount:words[6]};
      }finally{jointReadback.unmap();}
    }
    return decoded;
  };
  report.checkpoints.push({stage:'initial',...await feedback()});show();
  const optics=new URLSearchParams(location.search).get('optics')==='1';
  const compare=new URLSearchParams(location.search).get('compare')==='1';
  if(optics){
    const capReaderSource=analytic?sources.massCap+'\n'+sources.capRay+'\n'+createMassCapSideWGSL()+'\n'+createComponentCapViewSource():undefined;
    const source=window.EngineShaderChunks.webgpuRay.createGlassLiquidViewWGSL({floorY:scene.floorY,surfaceModel:'sparse-geometric',analyticCaps:analytic,capReaderSource});
    opticalSource=source;
    const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(source.replaceAll('\r\n','\n')));
    report.viewShaderHash=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
    report.phase='optical-pipeline';show();
    renderer=await createGlassLiquidView(device,runtime.renderData.field,source,'rgba8unorm',
      {surfaceModel:'sparse-geometric',status:runtime.renderData.status,profileGpu:profile,analyticCaps:analytic,components:analytic?runtime.renderData.components:undefined});
    if(compare){
      const baselineSource=window.EngineShaderChunks.webgpuRay.createGlassLiquidViewWGSL({
        floorY:scene.floorY,surfaceModel:'sparse-geometric',sparseRangePruning:false,analyticCaps:analytic,capReaderSource});
      baselineRenderer=await createGlassLiquidView(device,runtime.renderData.field,baselineSource,'rgba8unorm',
        {surfaceModel:'sparse-geometric',status:runtime.renderData.status,profileGpu:profile,analyticCaps:analytic,components:analytic?runtime.renderData.components:undefined});
    }
    target=device.createTexture({size:resolution,format:'rgba8unorm',usage:GPUTextureUsage.RENDER_ATTACHMENT|GPUTextureUsage.COPY_SRC});
    pixels=device.createBuffer({size:dimensions.byteLength,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
  }
  const paintRgba=(data,drawW,res)=>{
    if(!data)return;
    const image=new ImageData(drawW??dimensions.width,res??dimensions.height);
    if(drawW&&drawW!==dimensions.width){
      for(let y=0;y<res;y++)image.data.set(data.subarray(y*drawW*4,y*drawW*4+drawW*4),y*drawW*4);
    }else{
      image.data.set(data);
    }
    canvas.width=image.width;canvas.height=image.height;canvas.getContext('2d').putImageData(image,0,0);
  };
  const capture=async(view,cameraPacked,{paint=true}={})=>{
    if(!view)return;
    const params=cameraPacked??packGlassViewCamera(scene,1);
    const rendered=view.draw(target.createView(),params);await rendered.completion;
    const encoder=device.createCommandEncoder();
    encoder.copyTextureToBuffer({texture:target},{buffer:pixels,bytesPerRow:dimensions.bytesPerRow},resolution);
    device.queue.submit([encoder.finish()]);await pixels.mapAsync(GPUMapMode.READ);
    try{
      const bytes=new Uint8Array(pixels.getMappedRange());const image=new ImageData(...resolution);
      for(let y=0;y<dimensions.height;y++){
        const offset=y*dimensions.bytesPerRow;const rowBytes=dimensions.width*4;
        image.data.set(bytes.subarray(offset,offset+rowBytes),y*rowBytes);
      }
      const packed={gpuViewMs:await rendered.measurement,data:new Uint8Array(image.data),...countGlassOpticalDiagnostics(image.data)};
      if(paint)paintRgba(packed.data);
      return packed;
    }finally{pixels.unmap();}
  };
  const draw=async()=>{
    if(!renderer)return;
    if(!baselineRenderer){const result=await capture(renderer);return {gpuViewMs:result.gpuViewMs,invalidPixels:result.invalidPixels,exhaustedPixels:result.exhaustedPixels,diagnostics:result.diagnostics,samples:result.samples,resolution};}
    // Same committed field/camera, alternating order; discard two warm-up pairs.
    const baseline=[],pruned=[];let byteDifferences=0,invalidPixels=0,exhaustedPixels=0;const diagnostics={};
    for(let sample=0;sample<9;sample++){
      let before,after;
      if(sample%2){after=await capture(renderer);before=await capture(baselineRenderer);}
      else{before=await capture(baselineRenderer);after=await capture(renderer);}
      for(const result of [before,after]){
        invalidPixels=Math.max(invalidPixels,result.invalidPixels);exhaustedPixels=Math.max(exhaustedPixels,result.exhaustedPixels);
        for(const [name,count] of Object.entries(result.diagnostics))diagnostics[name]=Math.max(diagnostics[name]??0,count);
      }
      const differences=after.data.reduce((n,value,i)=>n+(value!==before.data[i]),0);
      byteDifferences=Math.max(byteDifferences,differences);
      if(differences)throw Error(`range-pruned view differs in ${differences} bytes`);
      if(sample>=2){baseline.push(before.gpuViewMs);pruned.push(after.gpuViewMs);}
    }
    const median=values=>values.every(Number.isFinite)?[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)]:null;
    return {gpuViewMs:median(pruned),baselineGpuViewMs:median(baseline),baselineSamples:baseline,
      prunedSamples:pruned,byteDifferences,invalidPixels,exhaustedPixels,diagnostics,resolution};
  };
  // Diagnostic-only, bounded snapshots of the admitted pair, never solver state.
  // Prefix: little-endian u32 JSON-header byte length, then UTF-8 header + buffers.
  const snapshotFamilies=new Set();
  const saveFailureSnapshot=async(frame,optical)=>{
    if(!analytic||new URLSearchParams(location.search).get('snapshot')!=='1'||!optical?.samples?.length)return;
    const family=optical.samples[0].family;
    if(snapshotFamilies.has(family)||snapshotFamilies.size>=2)return;
    const names=['field','components','status'],parts=[],sizes={};
    for(const name of names){
      const buffer=runtime.renderData[name];
      if(!Number.isSafeInteger(buffer.size)||buffer.size<=0||buffer.size>64*1024*1024)throw Error('snapshot buffer exceeds diagnostic bound');
      const read=device.createBuffer({size:buffer.size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
      try{
        const encoder=device.createCommandEncoder();encoder.copyBufferToBuffer(buffer,0,read,0,buffer.size);
        device.queue.submit([encoder.finish()]);await read.mapAsync(GPUMapMode.READ);
        parts.push(new Uint8Array(read.getMappedRange()).slice());sizes[name]=buffer.size;read.unmap();
      }finally{read.destroy();}
    }
    const encoded=encodeGlassOpticalSnapshot({frame,resolution,camera:Array.from(packGlassViewCamera(scene,1)),optical,
      shaderHash:report.viewShaderHash,shader:opticalSource,scope:'accepted render pair; not solver restart state'},
      Object.fromEntries(names.map((name,i)=>[name,parts[i]])));
    const link=document.createElement('a');link.download=`glass-optical-${frame}-${family}.bin`;
    link.href=URL.createObjectURL(new Blob([encoded],{type:'application/octet-stream'}));
    link.textContent=`Snapshot ${frame} ${family}`;document.body.append(link);
    snapshotFamilies.add(family);
    report.snapshots??=[];report.snapshots.push({frame,family,filename:link.download,sizes});
    if(location.origin==='http://127.0.0.1:4176'){
      const saved=await fetch('http://127.0.0.1:4177/optical-snapshot',{
        method:'POST',headers:{'Content-Type':'application/octet-stream'},body:encoded,
        signal:AbortSignal.timeout(15000)});
      const receipt=await saved.json();if(!saved.ok)throw Error(`snapshot receiver: ${receipt.error}`);
      report.snapshots.at(-1).receipt=receipt;
    }
  };
  const floorWitness=new URLSearchParams(location.search).get('floorWitness')==='1';
  const floorViewParam=new URLSearchParams(location.search).get('floorView');
  const floorView=floorViewParam==='1';
  const floorViewOverhead=floorViewParam==='overhead';
  if((floorView||floorViewOverhead)&&(!optics||!floorWitness))throw Error('floorView requires optics=1 and floorWitness=1');
  const checkpoints=new Set([0,29,79,119,159,198]);let last;
  for(let frame=0;frame<199;frame++){
    const time=frame*.025;
    const intent=time<.75?{linearVelocity:{x:0,y:.12,z:0}}:time<2.75?{angularVelocity:{x:0,y:0,z:-Math.PI/4}}:{};
    const started=performance.now();
    const result=runtime.submitFrame(prepareGlassControlFrame(scene,intent,.025));await result.render.completion;
    last=await feedback(result.simulation);
    scene.vessel.pose={position:last.position,orientation:last.orientation};scene.vessel.previousPose=structuredClone(scene.vessel.pose);
    if(checkpoints.has(frame)){
      report.phase=`frame-${frame}`;
      const updateQueueFeedbackMs=performance.now()-started;
      const optical=await draw();
      report.checkpoints.push({stage:frame,...last,updateQueueFeedbackMs,...optical});
      await saveFailureSnapshot(frame,optical);show();
    }
  }
  if(Math.abs(last.clock-4.975)>.00001)throw Error('published time does not match committed controls');
  if(floorWitness){
    report.floorWitness=await witnessCommittedSparseFloor(device,runtime.renderData.field,runtime.renderData.status,scene,{
      verticalRays:true,
      webgpuRayFactory:window.EngineShaderChunks.webgpuRay,
    });
    report.floorWitnessCommittedFrame=198;
    if(floorView||floorViewOverhead){
      const committedPublication=await readCommittedSparsePublication(device,runtime.renderData.field);
      const captureNoPaint=(view,camera)=>capture(view,camera,{paint:false});
      const floorViewResult=await renderCommittedSparseFloorViews({
        device,
        renderer,
        capture:floorViewOverhead?captureNoPaint:capture,
        scene,
        aspect:dimensions.width/dimensions.height,
        floorWitness:report.floorWitness,
        opticalSource,
        renderOptions:{profileGpu:profile,analyticCaps:analytic,components:analytic?runtime.renderData.components:undefined},
        committedPublication,
        viewMode:floorViewOverhead?'overhead':'authored',
      });
      if(floorViewOverhead&&floorViewResult.wetRgb&&floorViewResult.dryRgb){
        const side=compositeFloorViewSideBySide(floorViewResult.wetRgb,floorViewResult.dryRgb,dimensions.width,dimensions.height);
        paintRgba(side.data,side.width,side.height);
        report.floorViewCanvas=Object.freeze({layout:'wet-left|dry-right',width:side.width,height:side.height});
      }
      const {wetRgb:droppedWet,dryRgb:droppedDry,...floorViewReport}=floorViewResult;
      void droppedWet;void droppedDry;
      report.floorView=floorViewReport;
      report.floorViewScope=SPARSE_FLOOR_VIEW_SCOPE;
    }
    show();
  }
  report.phase=report.errors.length?'failed':'passed';
  if(optics&&report.checkpoints.some(c=>c.invalidPixels>0||c.exhaustedPixels>0)){
    report.phase='failed';report.failure='optical diagnostic pixels present; runtime/pipeline completion is not visual acceptance';
  }
  report.scope=optics?'Actual authored fluid/sparse runtime and optical render; NOT conserved volume, puddle quality, native or full-scene FPS acceptance':
    'Actual authored fluid -> sparse runtime through full pour; NOT optical/volume/native/FPS acceptance';
}catch(error){report.phase='failed';report.failure=error.message;}
finally{
  await renderer?.dispose().catch(e=>{report.errors.push(e.message);});
  await baselineRenderer?.dispose().catch(e=>{report.errors.push(e.message);});
  await runtime?.dispose().catch(e=>{report.errors.push(e.message);});
  readback?.destroy();jointReadback?.destroy();target?.destroy();pixels?.destroy();device?.destroy();show();
}

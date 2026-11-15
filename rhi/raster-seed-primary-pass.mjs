import {createRasterSeedDispatches,rasterSeedLayoutEntries} from '../shaders/webgpu/raster-seed-dispatch.mjs';
import {captureRasterSeedFrame,RASTER_SEED_META_BYTES} from '../engine/render/raster-seed-frame.mjs';

/** Explicit WebGPU-only owner. The host supplies authoritative generations,
 * submits the encoder before afterSubmit, and recreates this owner on resize.
 * Borrowed callback targets must not escape; discard means never submit. */
export async function createRasterSeedPrimaryPass({device,source,selector,sceneBindGroupLayout,
  primaryBindGroupLayout,targetWidth,targetHeight,maxViews=1}={}){
  if(!device?.createComputePipelineAsync||!device.queue?.onSubmittedWorkDone||
    !sceneBindGroupLayout||!primaryBindGroupLayout||
    ![targetWidth,targetHeight].every(n=>Number.isInteger(n)&&n>0&&n<=16384)||
    !Number.isInteger(maxViews)||maxViews<1||maxViews>8)throw TypeError('Bounded WebGPU seed owner required');
  const modules=createRasterSeedDispatches(source,selector),resources=[],views=[];
  const destroy=()=>{for(const resource of resources)resource.destroy();};
  let covered,fallback;
  try{
    const seedLayout=device.createBindGroupLayout({entries:rasterSeedLayoutEntries()});
    const layout=device.createPipelineLayout({bindGroupLayouts:[sceneBindGroupLayout,primaryBindGroupLayout,seedLayout]});
    covered=await device.createComputePipelineAsync({layout,compute:{module:device.createShaderModule({code:modules.covered}),entryPoint:modules.coveredEntry}});
    fallback=await device.createComputePipelineAsync({layout,compute:{module:device.createShaderModule({code:modules.fallback}),entryPoint:modules.fallbackEntry}});
    for(let slot=0;slot<maxViews;slot++){
      const targets={};
      for(const name of ['hit','albedo','material','depth']){
        const texture=device.createTexture({label:`raster-seed-${slot}-${name}`,size:[targetWidth,targetHeight],
          format:name==='depth'?'depth32float':name==='hit'?'rgba32float':'rgba16float',usage:name==='depth'?16:20});
        resources.push(texture);targets[name]=texture.createView();
      }
      const metadata=device.createBuffer({size:RASTER_SEED_META_BYTES,usage:72});resources.push(metadata);
      const bindGroup=device.createBindGroup({layout:seedLayout,entries:[{binding:0,resource:{buffer:metadata}},
        ...['hit','albedo','material'].map((name,i)=>({binding:i+1,resource:targets[name]}))]});
      views.push({targets:Object.freeze(targets),metadata,bindGroup});
    }
  }catch(error){destroy();throw error;}
  let frame=null,disposed=false,disposing;
  function active(){if(disposed||!frame)throw Error('No active seed frame');return frame;}
  return Object.freeze({
    beginFrame(){if(disposed||frame)throw Error('Seed lifecycle violation');frame={slots:new Set(),encoder:null,encoding:false,failed:false};},
    encode(options={}){
      const {encoder,sceneBindGroup,primaryBindGroup,encodeSeed}=options;
      const input=options.frame??options;
      const f=active();
      if(f.failed||f.encoding)throw Error('Seed frame requires discard');
      if(!encoder?.beginRenderPass||!encoder?.beginComputePass||!sceneBindGroup||!primaryBindGroup||typeof encodeSeed!=='function')return false;
      if(f.encoder&&f.encoder!==encoder)throw Error('Mixed seed encoders');
      let captured,snapshot;
      try{
        if(input?.targetWidth!==targetWidth||input?.targetHeight!==targetHeight||input?.enabled===false||
          !Number.isInteger(input?.viewSlot)||input.viewSlot<0||input.viewSlot>=maxViews)return false;
        captured=captureRasterSeedFrame(input);
        snapshot=Object.freeze({...input,uniforms:input.uniforms.slice(),viewport:Object.freeze({...input.viewport})});
      }catch{return false;}
      if(f.slots.has(input.viewSlot))throw Error('Duplicate seed view slot');
      const view=views[input.viewSlot];f.slots.add(input.viewSlot);f.encoder=encoder;f.encoding=true;
      try{
        const clear=encoder.beginRenderPass({colorAttachments:['albedo','hit','material'].map(name=>({view:view.targets[name],
          loadOp:'clear',storeOp:'store',clearValue:{r:0,g:0,b:0,a:0}})),
          depthStencilAttachment:{view:view.targets.depth,depthLoadOp:'clear',depthStoreOp:'store',depthClearValue:1}});
        clear.end();
        const result=encodeSeed(Object.freeze({encoder,...view.targets,viewport:snapshot.viewport,frame:snapshot}));
        if(result!=null&&typeof result.then==='function'){
          Promise.resolve(result).catch(()=>{});
          throw TypeError('Seed callback must be synchronous');
        }
        if(result===false)throw Error('Seed callback refused; discard encoder');
        if(!captured.matches(input)||!captured.matches(snapshot))throw Error('Stale seed frame; discard encoder');
        device.queue.writeBuffer(view.metadata,0,captured.metadata());
        const pass=encoder.beginComputePass();
        pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,primaryBindGroup);pass.setBindGroup(2,view.bindGroup);
        for(const pipeline of [covered,fallback]){pass.setPipeline(pipeline);pass.dispatchWorkgroups(Math.ceil(snapshot.viewport.width/8),Math.ceil(snapshot.viewport.height/8));}
        pass.end();return true;
      }catch(error){f.failed=true;throw error;}finally{f.encoding=false;}
    },
    afterSubmit(encoder){const f=active();if(f.encoding||f.failed||!f.encoder||encoder!==f.encoder)throw Error('Seed submission mismatch');frame=null;},
    discard(encoder){const f=active();if(f.encoding)throw Error('Seed callback active');
      if(encoder&&f.encoder&&encoder!==f.encoder)throw Error('Seed discard encoder mismatch');frame=null;},
    dispose(){
      if(disposing)return disposing;
      if(frame)throw Error('Submit or discard seed frame before disposal');
      disposed=true;
      disposing=(async()=>{await device.queue.onSubmittedWorkDone();destroy();})().catch(error=>{
        disposing=null;throw error;
      });return disposing;
    }
  });
}

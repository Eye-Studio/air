import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';
import {createGpuBufferRetirement} from './gpu-buffer-retirement.mjs';
import {packLocalFogFrame} from '../engine/render/local-fog-frame.mjs';

export async function createWebGPULocalFog(device){
  const retirement=createGpuBufferRetirement(device),slots=[];let scratch=null,next=0,closed=false,failure=null,pending=null;
  const replaced=[];
  const releaseReplaced=()=>{
    if(!replaced.length)return Promise.resolve();
    for(const texture of replaced.splice(0))retirement.submitted(texture);
    return retirement.completion(Promise.resolve()).catch(error=>{failure=error;throw error;});
  };
  const source=createLocalFogComposeWGSL(),module=device.createShaderModule({label:'local-fog-compose',code:source});
  const errors=(await module.getCompilationInfo()).messages.filter(x=>x.type==='error');if(errors.length)throw Error(errors.map(x=>x.message).join('\n'));
  const visibility=GPUShaderStage.COMPUTE;
  const layout=device.createBindGroupLayout({entries:[{binding:0,visibility,buffer:{type:'uniform',minBindingSize:128}},
    {binding:1,visibility,texture:{sampleType:'float'}},{binding:2,visibility,texture:{sampleType:'unfilterable-float'}},
    {binding:3,visibility,storageTexture:{access:'write-only',format:'rgba16float'}}]});
  const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module,entryPoint:'localFogComposeMain'}});
  return {
    beginFrame(){retirement.assertLive();if(pending)throw Error('Local fog encoder must be submitted or discarded');next=0;},
    afterSubmit(encoder){
      if(!pending)return Promise.resolve();
      if(pending!==encoder)throw Error('Local fog submit encoder mismatch');
      pending=null;return releaseReplaced();
    },
    discard(encoder){
      if(!pending)return;
      if(pending!==encoder)throw Error('Local fog discard encoder mismatch');
      pending=null;releaseReplaced().catch(()=>{});
    },
    encode({encoder,color,depth,viewport,view,frame,volume,sourceRadiance}){
      retirement.assertLive();if(closed||failure)throw Error('Local fog closed or retirement failed',{cause:failure});
      if(pending&&pending!==encoder)throw Error('Local fog encoder must be submitted or discarded');
      if(!volume||volume.kind!=='local-fog-ellipsoid-v1')throw TypeError('Local fog volume required');
      const {x,y,width,height}=viewport;
      if(![x,y,width,height].every(Number.isSafeInteger)||x<0||y<0||width<1||height<1||x+width>color.width||y+height>color.height||next>=16)
        throw RangeError('Local fog viewport/draw budget');
      if(color.format!=='rgba16float'||depth.format!=='rgba32float'||depth.width!==color.width||depth.height!==color.height)throw TypeError('Local fog HDR/metric targets required');
      const packet=packLocalFogFrame({viewport,view,frame,volume,sourceRadiance});
      pending=encoder;
      if(!scratch||scratch.width!==color.width||scratch.height!==color.height){
        if(scratch){replaced.push(scratch);scratch=null;}
        scratch=device.createTexture({label:'local-fog-scratch',size:[color.width,color.height],format:'rgba16float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC});
      }
      let buffer=slots[next++];if(!buffer){buffer=retirement.own(device.createBuffer({label:'local-fog-frame',size:128,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));slots.push(buffer);}
      device.queue.writeBuffer(buffer,0,packet);
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer}},{binding:1,resource:color.createView()},{binding:2,resource:depth.createView()},{binding:3,resource:scratch.createView()}]});
      const pass=encoder.beginComputePass({label:'local-fog-compose'});pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));pass.end();
      encoder.copyTextureToTexture({texture:scratch,origin:[x,y,0]},{texture:color,origin:[x,y,0]},[width,height]);
    },
    dispose(){if(pending)return Promise.reject(Error('Discard local fog encoder before disposal'));closed=true;if(scratch){retirement.own(scratch);scratch=null;}return retirement.dispose();},
  };
}

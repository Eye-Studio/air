import {createLocalFogComposeWGSL} from '../shaders/webgpu/local-fog-compose.mjs';
import {createGpuBufferRetirement} from './gpu-buffer-retirement.mjs';

export async function createWebGPULocalFog(device){
  const retirement=createGpuBufferRetirement(device),slots=[];let scratch=null,next=0,closed=false,failure=null;
  const source=createLocalFogComposeWGSL(),module=device.createShaderModule({label:'local-fog-compose',code:source});
  const errors=(await module.getCompilationInfo()).messages.filter(x=>x.type==='error');if(errors.length)throw Error(errors.map(x=>x.message).join('\n'));
  const visibility=GPUShaderStage.COMPUTE;
  const layout=device.createBindGroupLayout({entries:[{binding:0,visibility,buffer:{type:'uniform',minBindingSize:128}},
    {binding:1,visibility,texture:{sampleType:'float'}},{binding:2,visibility,texture:{sampleType:'unfilterable-float'}},
    {binding:3,visibility,storageTexture:{access:'write-only',format:'rgba16float'}}]});
  const pipeline=await device.createComputePipelineAsync({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module,entryPoint:'localFogComposeMain'}});
  return {
    beginFrame(){retirement.assertLive();next=0;},
    encode({encoder,color,depth,viewport,view,frame,volume,sourceRadiance}){
      retirement.assertLive();if(closed||failure)throw Error('Local fog closed or retirement failed',{cause:failure});
      if(!volume||volume.kind!=='local-fog-ellipsoid-v1')throw TypeError('Local fog volume required');
      const {x,y,width,height}=viewport;
      if(![x,y,width,height].every(Number.isSafeInteger)||x<0||y<0||width<1||height<1||x+width>color.width||y+height>color.height||next>=16)
        throw RangeError('Local fog viewport/draw budget');
      if(color.format!=='rgba16float'||depth.format!=='rgba32float'||depth.width!==color.width||depth.height!==color.height)throw TypeError('Local fog HDR/metric targets required');
      if(!scratch||scratch.width!==color.width||scratch.height!==color.height){
        if(scratch){retirement.submitted(scratch);scratch=null;retirement.completion(Promise.resolve()).catch(error=>{failure=error;});}
        scratch=device.createTexture({label:'local-fog-scratch',size:[color.width,color.height],format:'rgba16float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC});
      }
      const packet=new Float32Array(32),rect=new Uint32Array(packet.buffer);rect.set([x,y,width,height]);
      const keys=['x','y','z'],world=keys.map(k=>view.renderOrigin[k]+(view.camPos?.[k]??0));
      const delta=world.map((v,i)=>v-volume.center[i]);
      const project=v=>volume.axes.map((axis,i)=>axis.reduce((s,a,k)=>s+a*v[k],0)/volume.radii[i]);
      packet.set(project(delta),4);packet.set(project(keys.map(k=>view.camForward[k])),8);
      packet.set(project(keys.map(k=>view.camRight[k])),12);packet.set(project(keys.map(k=>view.camUp[k])),16);
      packet.set([Math.tan(frame.fov*Math.PI/360),volume.coreRadius,volume.extinction,1e7],20);
      packet.set(sourceRadiance,24);
      if(!packet.every(Number.isFinite))throw RangeError('Finite fog frame required');
      let buffer=slots[next++];if(!buffer){buffer=retirement.own(device.createBuffer({label:'local-fog-frame',size:128,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));slots.push(buffer);}
      device.queue.writeBuffer(buffer,0,packet);
      const group=device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer}},{binding:1,resource:color.createView()},{binding:2,resource:depth.createView()},{binding:3,resource:scratch.createView()}]});
      const pass=encoder.beginComputePass({label:'local-fog-compose'});pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));pass.end();
      encoder.copyTextureToTexture({texture:scratch,origin:[x,y,0]},{texture:color,origin:[x,y,0]},[width,height]);
    },
    dispose(){closed=true;if(scratch){retirement.own(scratch);scratch=null;}return retirement.dispose();},
  };
}

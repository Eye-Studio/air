import {withAtmosphereShadowMap,atmosphereShadowMapEntries} from '../shaders/webgpu/atmosphere-shadow-map.mjs';
import {disabledSunShadowReceiver} from '../engine/render/static-sun-shadow-receiver.mjs';
import {createGpuBufferRetirement} from './gpu-buffer-retirement.mjs';

/** Optional owner; scene inputs/output and shadow map are borrowed. Caller
 * submits the whole encoder before afterSubmit, or discards it permanently. */
export async function createAtmosphereShadowMapPass(device,{source,selector,sceneLayout,atmosphereLayout,
  entryPoint='atmosphereMain',entrySource='',maxViews=16}={}){
  if(!sceneLayout||!atmosphereLayout||!Number.isInteger(maxViews)||maxViews<1||maxViews>64
    ||typeof entrySource!=='string'||!/^\w+$/.test(entryPoint))throw TypeError('Atmosphere layouts and bounded view budget required');
  const transformed=withAtmosphereShadowMap(source,selector,{group:2});
  const code=selector.selectStageModuleSource(transformed+'\n'+entrySource,entryPoint);
  const shadowLayout=device.createBindGroupLayout({entries:atmosphereShadowMapEntries()});
  const module=device.createShaderModule({label:'atmosphere-shadow-map',code});
  const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
  if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
  const pipeline=await device.createComputePipelineAsync({label:'atmosphere-shadow-map',
    layout:device.createPipelineLayout({bindGroupLayouts:[sceneLayout,atmosphereLayout,shadowLayout]}),
    compute:{module,entryPoint}});
  const retirement=createGpuBufferRetirement(device),slots=[];
  const fallback=retirement.own(device.createTexture({label:'atmosphere-shadow-map-disabled',size:[1,1],format:'depth32float',usage:4}));
  const fallbackView=fallback.createView();
  let pending=null,open=false,next=0,failure=null;
  const live=()=>{retirement.assertLive();if(failure)throw Error('Atmosphere shadow owner fence failed',{cause:failure});};
  const match=e=>{if(!pending||pending!==e)throw Error('Atmosphere shadow pending encoder mismatch');};
  return{
    beginFrame(){live();if(pending)throw Error('Submit or discard prior atmosphere encoder');open=true;next=0;},
    encode(encoder,{sceneBindGroup,atmosphereBindGroup,receiver=disabledSunShadowReceiver(),shadowView=null,dispatch}={}){
      live();
      if(!open||next>=maxViews||pending&&pending!==encoder)throw Error('Atmosphere shadow frame/view budget');
      if(typeof encoder?.beginComputePass!=='function'||!sceneBindGroup||!atmosphereBindGroup)
        throw TypeError('Atmosphere encoder and borrowed groups required');
      if(!(receiver instanceof Float32Array)||receiver.length!==36||!receiver.every(Number.isFinite)
        ||![0,1].includes(receiver[32])||receiver[33]<0||receiver[33]>1
        ||[19,23,27].some(i=>receiver[i]!==0)||receiver[31]!==1)
        throw TypeError('Finite144B affine atmosphere shadow receiver required');
      if(receiver[32]===1&&!shadowView)throw Error('Enabled atmosphere shadow map view required');
      if(!Array.isArray(dispatch)||dispatch.length!==3||dispatch.some(x=>!Number.isInteger(x)||x<1
        ||x>(device.limits?.maxComputeWorkgroupsPerDimension??65535)))throw RangeError('Atmosphere dispatch');
      let slot=slots[next];
      if(!slot){slot={buffer:retirement.own(device.createBuffer({label:'atmosphere-shadow-map-frame',size:144,usage:64|8}))};slots.push(slot);}
      const snapshot=new Float32Array(receiver);
      const group=device.createBindGroup({layout:shadowLayout,entries:[{binding:0,resource:{buffer:slot.buffer,size:144}},
        {binding:1,resource:shadowView??fallbackView}]});
      pending=encoder;next++;
      device.queue.writeBuffer(slot.buffer,0,snapshot);
      const pass=encoder.beginComputePass({label:'atmosphere-shadow-map'});
      try{pass.setPipeline(pipeline);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,atmosphereBindGroup);
        pass.setBindGroup(2,group);pass.dispatchWorkgroups(...dispatch);}finally{pass.end();}
    },
    afterSubmit(encoder){live();match(encoder);pending=null;open=false;
      const completion=retirement.completion(Promise.resolve()).catch(e=>{failure=e;throw e;});completion.catch(()=>{});return completion;},
    discard(encoder){if(!pending)return;match(encoder);pending=null;open=false;},
    dispose(){if(pending)return Promise.reject(Error('Submit or discard atmosphere encoder before disposal'));open=false;return retirement.dispose();},
  };
}

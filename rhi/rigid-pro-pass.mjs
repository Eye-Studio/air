import {packRigidVertices} from './rigid-surface-pass.mjs';
import {createRigidProSurfaceWGSL} from '../shaders/webgpu/rigid-pro-surface.mjs';
import {staticSunShadowReceiverEntries} from '../shaders/webgpu/static-sun-shadow.mjs';
import {disabledSunShadowReceiver} from '../engine/render/static-sun-shadow-receiver.mjs';
import {cascadedSunShadowReceiverEntries} from '../shaders/webgpu/cascaded-sun-shadow-receiver.mjs';
import {disabledCascadedSunShadowReceiver} from '../engine/render/cascaded-sun-shadow-receiver.mjs';
import {createRigidPrimaryWGSL} from '../shaders/webgpu/rigid-primary.mjs';
import {packRasterPrimaryFrame} from '../engine/render/raster-primary-material.mjs';
export async function createRigidProPass(device,{frontFace='cw',maxDraws=64,staticSunShadows=false,cascadedSunShadows=false,primaryOpaque=false,primaryMetersPerUnit=1,primaryPlanetMaterial=false,primaryRayPlaneDepth=false}={}){
  if(typeof primaryOpaque!=='boolean')throw TypeError('Explicit primary opaque capability required');
  if(typeof primaryPlanetMaterial!=='boolean')throw TypeError('Explicit primary planet material capability required');
  if(primaryPlanetMaterial&&!primaryOpaque)throw Error('Planet material requires unlit primary');
  if(typeof primaryRayPlaneDepth!=='boolean')throw TypeError('Explicit primary ray-plane depth capability required');
  if(primaryRayPlaneDepth&&(!primaryOpaque||!primaryPlanetMaterial||primaryMetersPerUnit!==1))throw Error('Ray-plane depth requires metre planetary primary');
  if(primaryOpaque&&(staticSunShadows||cascadedSunShadows))throw Error('Unlit primary cannot own lighting/shadow bindings');
  if(!Number.isFinite(primaryMetersPerUnit)||primaryMetersPerUnit<2**-16||primaryMetersPerUnit>1e9||Math.fround(primaryMetersPerUnit)!==primaryMetersPerUnit)
    throw RangeError('Explicit finite F32 primary unit scale required');
  if(!primaryOpaque&&primaryMetersPerUnit!==1)throw Error('Scaled metric depth requires unlit primary');
  const scaledMetricDepth=primaryMetersPerUnit!==1;
  if(typeof staticSunShadows!=='boolean')throw TypeError('Static sunlight shadow capability must be boolean');
  if(typeof cascadedSunShadows!=='boolean'||cascadedSunShadows&&!staticSunShadows)throw TypeError('Cascaded shadows require static Sun shadows');
  const shadowBytes=cascadedSunShadows?224:144;
  const disabledReceiver=cascadedSunShadows?disabledCascadedSunShadowReceiver:disabledSunShadowReceiver;
  if(!['cw','ccw'].includes(frontFace)||!Number.isSafeInteger(maxDraws)||maxDraws<1||maxDraws>256)throw RangeError('Rigid Pro options');
  const layout=device.createBindGroupLayout({entries:[
    {binding:0,visibility:3,buffer:{type:'uniform',minBindingSize:416}},
    {binding:1,visibility:2,sampler:{type:'filtering'}},
    {binding:2,visibility:2,texture:{sampleType:'float'}},
    {binding:3,visibility:2,texture:{sampleType:'unfilterable-float'}},
  ]});
  const shadowLayout=staticSunShadows?device.createBindGroupLayout({entries:(cascadedSunShadows?cascadedSunShadowReceiverEntries:staticSunShadowReceiverEntries)(2)}):null;
  const label=primaryOpaque?'rigid-primary-material':'rigid-pro-surface';
  const module=device.createShaderModule({label,code:primaryOpaque?createRigidPrimaryWGSL({scaledMetricDepth,planetMaterial:primaryPlanetMaterial,rayPlaneDepth:primaryRayPlaneDepth}):createRigidProSurfaceWGSL({staticSunShadows,cascadedSunShadows})});
  const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
  if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
  const pipeline=await device.createRenderPipelineAsync({label,layout:device.createPipelineLayout({bindGroupLayouts:[layout,...(shadowLayout?[shadowLayout]:[])]}),
    vertex:{module,entryPoint:'vsMain',buffers:[{arrayStride:32,attributes:[
      {shaderLocation:0,offset:0,format:'float32x3'},{shaderLocation:1,offset:12,format:'float32x3'},{shaderLocation:2,offset:24,format:'float32x2'},
    ]}]},fragment:{module,entryPoint:'fsMain',targets:[{format:'rgba16float'},{format:'rgba32float'},{format:'rgba16float'}]},
    primitive:{topology:'triangle-list',cullMode:primaryPlanetMaterial?'none':'back',frontFace},
    depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'less'}});
  const meshes=new Map(),retired=new Set(),slots=[];let next=0,closed=false,started=false;
  const emptyShadow=shadowLayout?device.createTexture({label:'rigid-sun-shadow-disabled',size:[1,1],format:'depth32float',usage:4}):null;
  const alive=()=>{if(closed)throw Error('Rigid Pro disposed');};
  const releaseRetired=mesh=>{if(retired.delete(mesh))mesh.buffers.forEach(b=>b.destroy());};
  return {
    // Prior encoders must have been submitted/discarded. Queue writes then order
    // after prior submissions; no full GPU fence is needed just to reuse uniforms.
    beginFrame(){alive();started=true;next=0;},
    shadowGeometry(handle){
      alive();const mesh=meshes.get(handle);if(!mesh)throw Error('Unknown rigid Pro mesh');
      return Object.freeze({vertexBuffer:mesh.buffers[0],indexBuffer:mesh.buffers[1],indexCount:mesh.count});
    },
    material(handle){
      alive();const mesh=meshes.get(handle);if(!mesh)throw Error('Unknown rigid Pro mesh');
      return Object.freeze({colorMap:mesh.colorView,sampler:mesh.sampler});
    },
    // Detach synchronously; this API is NOT a GPU fence. Before release(), the
    // caller MUST fence submitted users and discard every unsubmitted user,
    // including previously borrowed shadowGeometry buffers. Never submit those
    // discarded commands later. Material views/samplers remain caller-owned.
    // Pass disposal also owns unreleased retirees and needs the caller's fence.
    retire(handle){
      alive();const mesh=meshes.get(handle);if(!mesh)throw Error('Unknown rigid Pro mesh');
      meshes.delete(handle);retired.add(mesh);
      return Object.freeze({release(){releaseRetired(mesh);}});
    },
    upload(mesh,colorView,sampler){
      alive();const data=packRigidVertices(mesh),buffers=[];
      if(!colorView||!sampler)throw TypeError('Rigid Pro material resources');
      const limit=device.limits?.maxBufferSize??268435456;
      if(data.vertices.byteLength>limit||data.indices.byteLength>limit)throw RangeError('Rigid Pro device buffer budget');
      try{
        for(const [array,usage] of [[data.vertices,32],[data.indices,16]]){
          const buffer=device.createBuffer({label:'rigid-pro-mesh',size:array.byteLength,usage:usage|8});
          buffers.push(buffer);device.queue.writeBuffer(buffer,0,array);
        }
        const handle=Object.freeze({kind:'rigid-pro-mesh'});
        meshes.set(handle,{buffers,count:data.indices.length,colorView,sampler});return handle;
      }catch(error){buffers.forEach(b=>b.destroy());throw error;}
    },
    encode(encoder,handle,{frame,viewport,colorView,hitView,materialView,sceneHitView,depthView,clearDepth=false,sunShadow,primaryMaterial,indexRanges}){
      alive();const mesh=meshes.get(handle);if(!mesh)throw Error('Unknown rigid Pro mesh');
      let ranges=null;
      if(indexRanges!==undefined){
        if(!Array.isArray(indexRanges)||indexRanges.length>256)throw RangeError('Bounded rigid index ranges required');
        if(indexRanges.length===0)return;
        ranges=[];let end=0;
        for(const range of indexRanges){
          const firstIndex=range?.firstIndex,indexCount=range?.indexCount;
          if(!Number.isSafeInteger(firstIndex)||!Number.isSafeInteger(indexCount)||firstIndex<0||indexCount<=0
            ||firstIndex%3!==0||indexCount%3!==0||firstIndex<end||firstIndex>mesh.count||indexCount>mesh.count-firstIndex)
            throw RangeError('Ordered triangle-aligned rigid index ranges required');
          ranges.push({firstIndex,indexCount});end=firstIndex+indexCount;
        }
      }
      if(!started||next>=maxDraws)throw Error('Rigid Pro frame/draw budget');
      if(!(frame instanceof Float32Array)||frame.length!==104||!frame.every(Number.isFinite))throw RangeError('Rigid Pro frame ABI');
      if(!viewport||![viewport.x,viewport.y,viewport.width,viewport.height].every(Number.isSafeInteger)
        ||viewport.x<0||viewport.y<0||viewport.width<1||viewport.height<1)throw RangeError('Rigid Pro viewport');
      if(!colorView||!hitView||!materialView||!sceneHitView||!depthView||sceneHitView===hitView)throw Error('Rigid Pro requires immutable scene depth');
      if(primaryOpaque){
        if(colorView===hitView||colorView===materialView||hitView===materialView)throw Error('Primary material MRTs must be distinct');
        if(sceneHitView===colorView||sceneHitView===materialView)throw Error('Primary material cannot overwrite sampled scene depth');
        frame=packRasterPrimaryFrame(frame,primaryMaterial,scaledMetricDepth?primaryMetersPerUnit:undefined);
        if(primaryRayPlaneDepth){
          if([48,49,50,12,13,15].some(i=>frame[i]!==0))throw RangeError('Ray-plane depth requires camera-relative perspective');
          frame.set([viewport.width,viewport.height,0,viewport.x],96);frame[100]=viewport.y;
        }
      }else if(primaryMaterial!==undefined)throw Error('Primary material requires the unlit primary pass');
      const shadowPacket=shadowLayout?(sunShadow?.receiver??disabledReceiver()):null;
      if(shadowLayout&&(!(shadowPacket instanceof Float32Array)||shadowPacket.byteLength!==shadowBytes||!shadowPacket.every(Number.isFinite)))throw RangeError('Rigid shadow receiver ABI');
      let slot=slots[next];
      if(!slot){slot={buffer:device.createBuffer({label:'rigid-pro-frame',size:416,usage:64|8})};slots.push(slot);}
      next++;device.queue.writeBuffer(slot.buffer,0,frame);
      let shadowGroup;
      if(shadowLayout){
        slot.shadowBuffer??=device.createBuffer({label:'rigid-sun-shadow-receiver',size:shadowBytes,usage:64|8});
        device.queue.writeBuffer(slot.shadowBuffer,0,shadowPacket);
        shadowGroup=device.createBindGroup({layout:shadowLayout,entries:[{binding:0,resource:{buffer:slot.shadowBuffer}},
          {binding:1,resource:sunShadow?.view??emptyShadow.createView()},
          ...(cascadedSunShadows?[{binding:2,resource:sunShadow?.nearView??emptyShadow.createView()}]:[])]});
      }
      const group=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:slot.buffer}},
        {binding:1,resource:mesh.sampler},{binding:2,resource:mesh.colorView},{binding:3,resource:sceneHitView}]});
      const pass=encoder.beginRenderPass({label,colorAttachments:[colorView,hitView,materialView].map(view=>({view,loadOp:'load',storeOp:'store'})),
        depthStencilAttachment:{view:depthView,depthLoadOp:clearDepth?'clear':'load',depthStoreOp:'store',depthClearValue:1}});
      try{pass.setPipeline(pipeline);pass.setBindGroup(0,group);if(shadowGroup)pass.setBindGroup(1,shadowGroup);pass.setViewport(viewport.x,viewport.y,viewport.width,viewport.height,0,1);
        pass.setScissorRect(viewport.x,viewport.y,viewport.width,viewport.height);pass.setVertexBuffer(0,mesh.buffers[0]);pass.setIndexBuffer(mesh.buffers[1],'uint32');
        if(ranges)for(const range of ranges)pass.drawIndexed(range.indexCount,1,range.firstIndex,0,0);
        else pass.drawIndexed(mesh.count);
      }finally{pass.end();}
    },
    dispose(){if(closed)return;closed=true;for(const mesh of meshes.values())mesh.buffers.forEach(b=>b.destroy());meshes.clear();for(const mesh of retired)releaseRetired(mesh);for(const slot of slots){slot.buffer.destroy();slot.shadowBuffer?.destroy();}slots.length=0;emptyShadow?.destroy();},
  };
}

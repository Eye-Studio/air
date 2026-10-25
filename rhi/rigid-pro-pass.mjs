import {packRigidVertices} from './rigid-surface-pass.mjs';
import {RIGID_PRO_SURFACE_WGSL} from '../shaders/webgpu/rigid-pro-surface.mjs';
export async function createRigidProPass(device,{frontFace='cw',maxDraws=64}={}){
  if(!['cw','ccw'].includes(frontFace)||!Number.isSafeInteger(maxDraws)||maxDraws<1||maxDraws>256)throw RangeError('Rigid Pro options');
  const layout=device.createBindGroupLayout({entries:[
    {binding:0,visibility:3,buffer:{type:'uniform',minBindingSize:416}},
    {binding:1,visibility:2,sampler:{type:'filtering'}},
    {binding:2,visibility:2,texture:{sampleType:'float'}},
    {binding:3,visibility:2,texture:{sampleType:'unfilterable-float'}},
  ]});
  const module=device.createShaderModule({label:'rigid-pro-surface',code:RIGID_PRO_SURFACE_WGSL});
  const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');
  if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
  const pipeline=await device.createRenderPipelineAsync({label:'rigid-pro-surface',layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
    vertex:{module,entryPoint:'vsMain',buffers:[{arrayStride:32,attributes:[
      {shaderLocation:0,offset:0,format:'float32x3'},{shaderLocation:1,offset:12,format:'float32x3'},{shaderLocation:2,offset:24,format:'float32x2'},
    ]}]},fragment:{module,entryPoint:'fsMain',targets:[{format:'rgba16float'},{format:'rgba32float'},{format:'rgba16float'}]},
    primitive:{topology:'triangle-list',cullMode:'back',frontFace},
    depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'less'}});
  const meshes=new Map(),slots=[];let next=0,closed=false,started=false;
  const alive=()=>{if(closed)throw Error('Rigid Pro disposed');};
  return {
    // Prior encoders must have been submitted/discarded. Queue writes then order
    // after prior submissions; no full GPU fence is needed just to reuse uniforms.
    beginFrame(){alive();started=true;next=0;},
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
    encode(encoder,handle,{frame,viewport,colorView,hitView,materialView,sceneHitView,depthView,clearDepth=false}){
      alive();const mesh=meshes.get(handle);if(!mesh)throw Error('Unknown rigid Pro mesh');
      if(!started||next>=maxDraws)throw Error('Rigid Pro frame/draw budget');
      if(!(frame instanceof Float32Array)||frame.length!==104||!frame.every(Number.isFinite))throw RangeError('Rigid Pro frame ABI');
      if(!viewport||![viewport.x,viewport.y,viewport.width,viewport.height].every(Number.isSafeInteger)
        ||viewport.x<0||viewport.y<0||viewport.width<1||viewport.height<1)throw RangeError('Rigid Pro viewport');
      if(!colorView||!hitView||!materialView||!sceneHitView||!depthView||sceneHitView===hitView)throw Error('Rigid Pro requires immutable scene depth');
      let slot=slots[next];
      if(!slot){slot={buffer:device.createBuffer({label:'rigid-pro-frame',size:416,usage:64|8})};slots.push(slot);}
      next++;device.queue.writeBuffer(slot.buffer,0,frame);
      const group=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:slot.buffer}},
        {binding:1,resource:mesh.sampler},{binding:2,resource:mesh.colorView},{binding:3,resource:sceneHitView}]});
      const pass=encoder.beginRenderPass({label:'rigid-pro-surface',colorAttachments:[colorView,hitView,materialView].map(view=>({view,loadOp:'load',storeOp:'store'})),
        depthStencilAttachment:{view:depthView,depthLoadOp:clearDepth?'clear':'load',depthStoreOp:'store',depthClearValue:1}});
      try{pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.setViewport(viewport.x,viewport.y,viewport.width,viewport.height,0,1);
        pass.setScissorRect(viewport.x,viewport.y,viewport.width,viewport.height);pass.setVertexBuffer(0,mesh.buffers[0]);pass.setIndexBuffer(mesh.buffers[1],'uint32');pass.drawIndexed(mesh.count);
      }finally{pass.end();}
    },
    dispose(){if(closed)return;closed=true;for(const mesh of meshes.values())mesh.buffers.forEach(b=>b.destroy());meshes.clear();for(const slot of slots)slot.buffer.destroy();slots.length=0;},
  };
}

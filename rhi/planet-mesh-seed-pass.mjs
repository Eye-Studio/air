import { PLANET_MESH_SEED_WGSL } from '../shaders/webgpu/planet-mesh-seed.mjs';

const vector = (value, name) => {
  if (!value || !['x','y','z'].every(key => typeof value[key] === 'number' && Number.isFinite(value[key])))
    throw TypeError('Planet seed ' + name);
  return value;
};
const dot = (a,b) => a.x*b.x+a.y*b.y+a.z*b.z;

export function packPlanetSeedFrame({anchor,camera,viewport,near=.01,sampleOffset={x:0,y:0}}) {
  vector(anchor,'anchor');vector(camera?.position,'camera');
  const {right,up,forward,fov}=camera;
  for(const [name,v]of Object.entries({right,up,forward})) {
    vector(v,name);if(Math.abs(dot(v,v)-1)>1e-4)throw RangeError('Planet seed unit basis');
  }
  if(Math.max(Math.abs(dot(right,up)),Math.abs(dot(right,forward)),Math.abs(dot(up,forward)))>1e-4)
    throw RangeError('Planet seed orthogonal basis');
  const handed=(right.y*up.z-right.z*up.y)*forward.x
    +(right.z*up.x-right.x*up.z)*forward.y+(right.x*up.y-right.y*up.x)*forward.z;
  if(handed>-.9998)throw RangeError('Planet seed camera handedness');
  if(typeof fov!=='number'||!Number.isFinite(fov)||fov<=0||fov>=179
    ||typeof near!=='number'||!Number.isFinite(near)||near<=0)throw RangeError('Planet seed projection');
  if(!viewport||!['x','y','width','height'].every(key=>Number.isSafeInteger(viewport[key]))
    ||viewport.x<0||viewport.y<0||viewport.width<1||viewport.height<1
    ||viewport.width>16777216||viewport.height>16777216)throw RangeError('Planet seed viewport');
  if(!sampleOffset||!['x','y'].every(key=>typeof sampleOffset[key]==='number'
    &&Number.isFinite(sampleOffset[key])&&Math.abs(sampleOffset[key])<=.25))throw RangeError('Planet seed sample offset');
  const data=new Float32Array(20);
  data.set([anchor.x-camera.position.x,anchor.y-camera.position.y,anchor.z-camera.position.z,0]);
  data.set([right.x,right.y,right.z,sampleOffset.x],4);
  data.set([up.x,up.y,up.z,sampleOffset.y],8);
  data.set([forward.x,forward.y,forward.z,Math.tan(fov*Math.PI/360)],12);
  data.set([viewport.width,viewport.height,near,0],16);
  if(!data.every(Number.isFinite)||data[15]<=0||data[18]<=0)throw RangeError('Planet seed f32 projection overflow');
  return data;
}

/** Separate unpublished geometry seed, not a primary-hit authority. Caller owns
 * output/depth targets and submits/discards the preceding encoder before reuse.
 * releaseMesh/dispose only after owned submissions retire (or encoders are
 * discarded); borrowed targets are never destroyed. Handles cannot outlive the
 * owner. maxMeshes bounds uploaded generations, not per-frame draw slots.
 */
export async function createPlanetMeshSeedPass(device,{maxDraws=128,maxMeshes=128}={}) {
  if(!Number.isSafeInteger(maxDraws)||maxDraws<1||maxDraws>2048)throw RangeError('Planet seed draw budget');
  if(!Number.isSafeInteger(maxMeshes)||maxMeshes<1||maxMeshes>2048)throw RangeError('Planet seed residency budget');
  const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:3,buffer:{type:'uniform',minBindingSize:80}}]});
  const module=device.createShaderModule({label:'planet-mesh-seed',code:PLANET_MESH_SEED_WGSL});
  const errors=(await module.getCompilationInfo()).messages.filter(message=>message.type==='error');
  if(errors.length)throw Error(errors.map(message=>message.message).join('\n'));
  const pipeline=await device.createRenderPipelineAsync({label:'planet-mesh-seed',
    layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
    vertex:{module,entryPoint:'vsMain',buffers:[{arrayStride:12,attributes:[{shaderLocation:0,offset:0,format:'float32x3'}]}]},
    fragment:{module,entryPoint:'fsMain',targets:[{format:'rgba32float'}]},
    primitive:{topology:'triangle-list',cullMode:'back',frontFace:'ccw'},
    depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'greater'}});
  const meshes=new Map(),slots=[];let closed=false,started=false,next=0;
  const alive=()=>{if(closed)throw Error('Planet seed closed');};
  return Object.freeze({
    beginFrame(){alive();started=true;next=0;},
    upload(mesh){
      alive();
      if(meshes.size>=maxMeshes)throw RangeError('Planet seed resident mesh budget');
      if(!(mesh?.positions instanceof Float32Array)||!(mesh.indices instanceof Uint32Array)
        ||mesh.positions.length<9||mesh.positions.length%3||mesh.indices.length<3||mesh.indices.length%3
        ||mesh.positions.length>3*257*257||mesh.indices.length>6*256*256
        ||!mesh.positions.every(Number.isFinite)||mesh.indices.some(index=>index>=mesh.positions.length/3))
        throw RangeError('Planet seed mesh payload');
      const anchor=vector(mesh.anchor,'mesh anchor');
      if(typeof mesh.generation!=='string'||!mesh.generation.trim())throw TypeError('Planet seed mesh generation');
      for(let i=0;i<mesh.indices.length;i+=3){
        const p=mesh.positions,a=mesh.indices[i]*3,b=mesh.indices[i+1]*3,c=mesh.indices[i+2]*3;
        const ux=p[b]-p[a],uy=p[b+1]-p[a+1],uz=p[b+2]-p[a+2];
        const vx=p[c]-p[a],vy=p[c+1]-p[a+1],vz=p[c+2]-p[a+2];
        const area=Math.hypot(uy*vz-uz*vy,uz*vx-ux*vz,ux*vy-uy*vx);
        if(!(area>0)||!Number.isFinite(area))throw RangeError('Planet seed degenerate packed triangle');
      }
      const buffers=[];
      try {
        for(const [array,usage]of [[mesh.positions,32],[mesh.indices,16]]) {
          if(array.byteLength>(device.limits?.maxBufferSize??268435456))throw RangeError('Planet seed device buffer budget');
          const buffer=device.createBuffer({label:'planet-seed-mesh',size:array.byteLength,usage:usage|8});
          buffers.push(buffer);device.queue.writeBuffer(buffer,0,array);
        }
        const handle=Object.freeze({kind:'planet-seed-mesh',generation:mesh.generation});
        meshes.set(handle,{buffers,count:mesh.indices.length,anchor:{...anchor}});return handle;
      }catch(error){for(const buffer of buffers)buffer.destroy();throw error;}
    },
    releaseMesh(handle){
      alive();const mesh=meshes.get(handle);if(!mesh)return false;
      meshes.delete(handle);for(const buffer of mesh.buffers)buffer.destroy();return true;
    },
    encode(encoder,handle,{camera,viewport,hitView,depthView,clear=false,near=.01,sampleOffset, timestampWrites}={}) {
      alive();const mesh=meshes.get(handle);if(!mesh)throw Error('Planet seed unknown mesh');
      if(!started||next>=maxDraws)throw Error('Planet seed beginFrame/draw budget');
      if(!hitView||!depthView||typeof clear!=='boolean')throw TypeError('Planet seed targets/clear');
      const data=packPlanetSeedFrame({anchor:mesh.anchor,camera,viewport,near,sampleOffset});
      const dimension=device.limits?.maxTextureDimension2D??16384;
      if(viewport.x>dimension-viewport.width||viewport.y>dimension-viewport.height)throw RangeError('Planet seed device viewport budget');
      let slot=slots[next];
      if(!slot){slot={buffer:device.createBuffer({label:'planet-seed-frame',size:80,usage:64|8})};slots.push(slot);}
      next++;device.queue.writeBuffer(slot.buffer,0,data);
      const group=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer:slot.buffer}}]});
      const pass=encoder.beginRenderPass({label:'planet-mesh-seed',timestampWrites,
        colorAttachments:[{view:hitView,loadOp:clear?'clear':'load',storeOp:'store',clearValue:{r:0,g:0,b:0,a:-1}}],
        depthStencilAttachment:{view:depthView,depthLoadOp:clear?'clear':'load',depthStoreOp:'store',depthClearValue:0}});
      try {
        pass.setPipeline(pipeline);pass.setBindGroup(0,group);
        pass.setViewport(viewport.x,viewport.y,viewport.width,viewport.height,0,1);
        pass.setScissorRect(viewport.x,viewport.y,viewport.width,viewport.height);
        pass.setVertexBuffer(0,mesh.buffers[0]);pass.setIndexBuffer(mesh.buffers[1],'uint32');pass.drawIndexed(mesh.count);
      }finally{pass.end();}
    },
    dispose(){if(closed)return;closed=true;for(const mesh of meshes.values())for(const buffer of mesh.buffers)buffer.destroy();
      meshes.clear();for(const slot of slots)slot.buffer.destroy();slots.length=0;},
  });
}

import {createStaticMeshQueryWGSL} from '../shaders/webgpu/static-mesh-query.mjs';
import {validateStaticMeshQueryPacket} from '../engine/render/static-mesh-query-packet.mjs';
import {createGpuBufferRetirement} from './gpu-buffer-retirement.mjs';

const MAX_WORK=8388608;
/** One immutable static geometry snapshot, bounded query batches, borrowed ray
 * input/output buffers. No lighting/material textures or scene-specific ABI. */
export async function createStaticMeshQueryPass(device,{packet,triangleSource,maxRays=4096,maxNodeVisits=2048,maxBatches=256}={}){
 if(!Number.isSafeInteger(maxRays)||maxRays<1||maxRays>65536
  ||!Number.isSafeInteger(maxNodeVisits)||maxNodeVisits<1||maxNodeVisits>262143
  ||!Number.isSafeInteger(maxBatches)||maxBatches<1||maxBatches>4096
  ||maxRays*maxNodeVisits>MAX_WORK)throw RangeError('Static mesh query work budget');
 if(!packet||!(packet.data instanceof Float32Array)||!(packet.normals instanceof Float32Array))throw TypeError('Static mesh query packet required');
 const snapshot={...packet,data:packet.data.slice(),normals:packet.normals.slice()};
 validateStaticMeshQueryPacket(snapshot);
 const {nodeCount,triangleOffset,triCount}=snapshot;
 const limit=device.limits?.maxStorageBufferBindingSize??134217728;
 if(snapshot.data.byteLength>limit||snapshot.normals.byteLength>limit||maxRays*64>limit)throw RangeError('Static mesh query storage limit');
 const retirement=createGpuBufferRetirement(device),slots=[];let next=0,pending=null,closed=false,started=false;
 const source=createStaticMeshQueryWGSL(triangleSource),module=device.createShaderModule({label:'static-mesh-query',code:source});
 const errors=(await module.getCompilationInfo()).messages.filter(m=>m.type==='error');if(errors.length)throw Error(errors.map(m=>m.message).join('\n'));
 const layout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:32}},
  ...[1,2,3].map(binding=>({binding,visibility:4,buffer:{type:'read-only-storage',minBindingSize:binding===1?96:binding===2?48:32}})),
  {binding:4,visibility:4,buffer:{type:'storage',minBindingSize:64}}]});
 const pipeline=await device.createComputePipelineAsync({label:'static-mesh-query',layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),compute:{module,entryPoint:'staticMeshQueryMain'}});
 const upload=(label,array)=>{
  const buffer=retirement.own(device.createBuffer({label,size:array.byteLength,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST}));device.queue.writeBuffer(buffer,0,array);return buffer;
 };
 let geometry,normals;
 try{geometry=upload('static-mesh-query-geometry',snapshot.data);normals=upload('static-mesh-query-normals',snapshot.normals);}
 catch(error){await retirement.dispose();throw error;}
 return {
  beginFrame(){retirement.assertLive();if(pending)throw Error('Submit or discard static mesh query encoder');next=0;started=true;},
  encode(encoder,{rays,results,count,anyHit=false,nodeBudget=maxNodeVisits}){
   retirement.assertLive();if(closed)throw Error('Static mesh query disposed');if(!started)throw Error('Begin static mesh query frame first');
   if(pending&&pending!==encoder)throw Error('Static mesh query encoder mismatch');
   if(!Number.isSafeInteger(count)||count<1||count>maxRays||!Number.isSafeInteger(nodeBudget)||nodeBudget<1||nodeBudget>maxNodeVisits
    ||typeof anyHit!=='boolean'||next>=maxBatches)throw RangeError('Static mesh query batch budget');
   if(!rays||!results||rays===results||rays.size<count*32||results.size<count*64)throw RangeError('Distinct complete ray/result buffers required');
   let buffer=slots[next];if(!buffer){buffer=retirement.own(device.createBuffer({label:'static-mesh-query-frame',size:32,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST}));slots.push(buffer);}next++;
   device.queue.writeBuffer(buffer,0,new Uint32Array([nodeCount,triangleOffset,triCount,count,Math.min(nodeBudget,nodeCount),anyHit?1:0,0,0]));
   const group=device.createBindGroup({layout,entries:[{binding:0,resource:{buffer}},{binding:1,resource:{buffer:geometry}},
    {binding:2,resource:{buffer:normals}},{binding:3,resource:{buffer:rays,size:count*32}},{binding:4,resource:{buffer:results,size:count*64}}]});
   pending=encoder;const pass=encoder.beginComputePass({label:'static-mesh-query'});
   try{pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(count/64));}finally{pass.end();}
  },
  afterSubmit(encoder){if(!pending)return;if(pending!==encoder)throw Error('Static mesh query submit encoder mismatch');pending=null;},
  discard(encoder){if(!pending)return;if(pending!==encoder)throw Error('Static mesh query discard encoder mismatch');pending=null;},
  dispose(){if(pending)return Promise.reject(Error('Discard static mesh query encoder before disposal'));closed=true;return retirement.dispose();},
 };
}

import {createSpectralCascadeMesh} from '../engine/water/spectral-cascade-mesh.mjs';
import {createCascadeSupportEdges} from '../engine/water/cascade-support.mjs';
import {cascadeSupportBuildSource} from '../shaders/webgpu/water-cascade-launch.mjs';
import {CASCADE_REFLECTION_ADMISSION_BYTES as STRIDE,cascadeReflectionAdmissionPrepareSource,
  CASCADE_REFLECTION_WAVE_HIT_BYTES as HIT_STRIDE,createCascadeReflectionAdmissionQuerySource} from '../shaders/webgpu/water-cascade-reflection-admission.mjs';

let topology;
const canonical=()=>topology??=(m=>({vertexCount:m.vertexCount,indexCount:m.indices.length,edges:createCascadeSupportEdges(m)}))(createSpectralCascadeMesh());
const buffers=g=>[g.vertices,g.basePositions,g.indices,g.visibilityNodes,g.visibilityInfo];

/** Encoder-only accepted-mesh check to the actual opaque endpoint distance.
 * Parent owns the geometry lease and retirement proof. CLEAR is local-mesh
 * clearance only, not global AIR or an exact affine world-frame certificate. */
export async function createCascadeReflectionAdmission(device,{capacity=32768,foldedSurface=false,workDiagnostics=false,
  wavefrontNearest=false,wavefrontCandidateCapacity,wavefrontCompare=false,onCompileEvent}={}){
  if(typeof workDiagnostics!=='boolean')throw TypeError('cascade nearest work diagnostics');
  if(typeof wavefrontNearest!=='boolean'||typeof wavefrontCompare!=='boolean'||wavefrontCompare&&!wavefrontNearest
    ||wavefrontNearest&&workDiagnostics)throw TypeError('cascade wavefront modes');
  if(typeof foldedSurface!=='boolean'||!Number.isSafeInteger(capacity)||capacity<1||capacity>1048576
    ||capacity*STRIDE>(device.limits?.maxStorageBufferBindingSize??134217728)
    ||capacity*STRIDE>(device.limits?.maxBufferSize??268435456)
    ||Math.ceil(capacity/32)>(device.limits?.maxComputeWorkgroupsPerDimension??65535))throw RangeError('cascade reflection admission capacity');
  const owned=[],records=new WeakMap();let active=null,closed=false,disposed=false;
  const allocate=(label,size,usage,data)=>{
    const b=device.createBuffer({label,size,usage,mappedAtCreation:!!data});owned.push(b);
    if(data){new Uint8Array(b.getMappedRange()).set(new Uint8Array(data.buffer,data.byteOffset,data.byteLength));b.unmap();}return b;
  };
  const destroy=()=>{while(owned.length){owned[0].destroy();owned.shift();}};
  async function compile(source,entryPoint){
    const startedAtMs=performance.now();
    const report=(state,error)=>{try{onCompileEvent?.({passId:entryPoint,stage:'pipeline',state,startedAtMs,
      timestampMs:performance.now(),elapsedMs:performance.now()-startedAtMs,...(error?{error:String(error.message??error)}:{})})?.catch?.(()=>{});}catch{}};
    report('running');device.pushErrorScope('validation');let pipeline;
    try{pipeline=device.createComputePipelineAsync({layout:'auto',compute:{module:device.createShaderModule({code:source,label:entryPoint}),entryPoint}});}
    catch(error){await Promise.allSettled([pipeline,device.popErrorScope()]);report('error',error);throw error;}
    const settled=await Promise.allSettled([pipeline,device.popErrorScope()]),failure=settled.find(r=>r.status==='rejected');
    const error=failure?.reason??settled[1].value;
    if(failure||error){report('error',error);throw error??Error('admission compilation failed');}
    report('ready');return settled[0].value;
  }
  const support=await compile(cascadeSupportBuildSource,'cascadeSupportMain');
  const prepare=await compile(cascadeReflectionAdmissionPrepareSource,'cascadeReflectionPrepareMain');
  const query=wavefrontNearest?null:await compile(createCascadeReflectionAdmissionQuerySource({foldedSurface,nearestSurface:true,workDiagnostics}),'cascadeReflectionAdmissionMain');
  const mesh=canonical();let edges,output,waveHits,meshFrame,ids,supportBuffer,limits;
  device.pushErrorScope('validation');
  try{
    edges=allocate('reflection cascade boundary',mesh.edges.byteLength,128,mesh.edges);
    output=allocate('reflection local admission',capacity*STRIDE,128|4);
    waveHits=allocate('reflection nearest water interface',capacity*HIT_STRIDE,128|4);
    meshFrame=allocate('reflection cascade mesh',16,64|8);
    ids=allocate('reflection cascade identity',16,64|8);
    supportBuffer=allocate('reflection cascade support',48,128|64);
    limits=allocate('reflection cascade work limits',16,64|8);
    device.queue.writeBuffer(limits,0,Uint32Array.of(256,2048,0,0));
  }catch(error){try{await device.popErrorScope();}finally{destroy();}throw error;}
  try{const error=await device.popErrorScope();if(error)throw error;}catch(error){destroy();throw error;}
  let wavefront;
  try{if(wavefrontNearest){
    const {createWaterNearestWavefront}=await import('./water-nearest-wavefront.mjs');
    wavefront=await createWaterNearestWavefront(device,{capacity,foldedSurface,candidateCapacity:wavefrontCandidateCapacity,
      compareReference:wavefrontCompare,onCompileEvent});
  }}catch(error){destroy();throw error;}
  const record=t=>{const r=records.get(t);if(!r||r!==active)throw Error('foreign cascade reflection admission');return r;};
  const b=(binding,buffer,size=buffer.size)=>({binding,resource:{buffer,size}});
  const group=(p,index,entries)=>device.createBindGroup({layout:p.getBindGroupLayout(index),entries});
  return Object.freeze({
    prepare({producer,geometryToken,queueOwner,queueSerial,queueBuffer,frameBuffer,endpointBinding,endpointExpected,directions,witness}={}){
      if(closed||active)throw Error('cascade reflection admission busy or closed');
      if(typeof producer?.getBinding!=='function'||![queueOwner,queueSerial].every(v=>Number.isInteger(v)&&v>0&&v<=0xffffffff)
        ||!Number.isSafeInteger(geometryToken?.serial)||geometryToken.serial<1)throw Error('cascade reflection admission identity');
      const geometry=producer.getBinding(geometryToken),held=buffers(geometry);
      if(held.some(v=>!v)||!!geometry.foldedSurface!==foldedSurface||!geometry.visibilityPlan
        ||geometry.vertexCount!==mesh.vertexCount||geometry.indexCount!==mesh.indexCount)throw Error('cascade reflection admission geometry');
      if(!Number.isSafeInteger(queueBuffer?.size)||queueBuffer.size<32+capacity*96||frameBuffer?.size!==240||endpointExpected?.size!==16
        ||!endpointBinding?.buffer||endpointBinding.count!==capacity||endpointBinding.size!==capacity*176
        ||directions?.format!=='rgba32float'||witness?.format!=='rgba32uint'
        ||directions.width!==witness.width||directions.height!==witness.height
        ||!(directions.usage&4)||!(witness.usage&4))throw Error('cascade reflection admission inputs');
      const expected=Uint32Array.of(queueOwner,queueSerial,geometryToken.serial>>>0,Math.floor(geometryToken.serial/2**32));
      const token=Object.freeze({geometryToken,queueOwner,queueSerial,count:capacity});
      active={token,producer,geometry,held,expected,queueBuffer,frameBuffer,endpointBinding,endpointExpected,directions,witness,phase:'prepared'};
      records.set(token,active);return token;
    },
    encode(encoder,token){
      const r=record(token);if(closed||r.phase!=='prepared')throw Error('cascade reflection admission not prepared');
      const current=r.producer.getBinding(token.geometryToken);
      if(!!current.foldedSurface!==foldedSurface||buffers(current).some((v,i)=>v!==r.held[i]))throw Error('cascade reflection admission lease changed');
      const [vertices,base,index,nodes,info]=r.held;
      const frame=new ArrayBuffer(16);new Float32Array(frame).set(token.geometryToken.meshCenter);new Uint32Array(frame)[2]=mesh.vertexCount;
      r.encoder=encoder;r.phase='encoding';
      try{
        device.queue.writeBuffer(meshFrame,0,frame);device.queue.writeBuffer(ids,0,r.expected);
        const supportGroup=group(support,0,[b(0,vertices),b(1,base),b(2,meshFrame),b(3,edges),b(4,ids),b(5,supportBuffer)]);
        const prepGroup=group(prepare,0,[b(0,r.queueBuffer),b(1,r.frameBuffer),b(2,r.endpointBinding.buffer,r.endpointBinding.size),
          {binding:3,resource:r.witness.createView()},b(4,r.endpointExpected),b(5,output),{binding:6,resource:r.directions.createView()},b(7,limits)]);
        const meshGroup=query?group(query,0,[b(0,vertices),b(1,base),b(2,meshFrame),b(4,index)]):null;
        const treeGroup=query?group(query,1,[b(0,nodes),b(1,vertices),b(2,index),b(3,info)]):null;
        const resultGroup=query?group(query,2,[b(0,output),b(1,supportBuffer),b(2,ids),b(3,waveHits)]):null;
        for(const [label,p,groups,count] of [['reflection cascade support',support,[supportGroup],1],
          ['reflection cascade endpoint ranges',prepare,[prepGroup],Math.ceil(capacity/64)],
          ...(query?[['reflection cascade wave admission',query,[meshGroup,treeGroup,resultGroup],Math.ceil(capacity/32)]]:[])]){
          const pass=encoder.beginComputePass({label});
          try{pass.setPipeline(p);groups.forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(count);}finally{pass.end();}
        }
        wavefront?.encode(encoder,{vertices,base,index,nodes,info,meshFrame,expected:ids,support:supportBuffer,admissions:output,waveHits});
        r.phase='encoded';
      }catch(error){r.phase='failed';throw error;}
    },
    getBinding(encoder,token){const r=record(token);if(r.phase!=='encoded'||r.encoder!==encoder)throw Error('cascade reflection admission requires matching encoder');
      return {buffer:output,size:capacity*STRIDE,count:capacity,queueOwner:token.queueOwner,queueSerial:token.queueSerial,
        waveHits:{buffer:waveHits,size:capacity*HIT_STRIDE,stride:HIT_STRIDE,...(wavefront?{wavefront:{buffer:wavefront.queue,size:32,candidateCapacity:wavefront.plan.candidateCapacity},
          ...(wavefront.referenceHits?{reference:{buffer:wavefront.referenceHits,size:capacity*HIT_STRIDE}}:{})}:{})},
        support:{buffer:supportBuffer,size:48},expected:{buffer:ids,size:16},mesh:{buffer:meshFrame,size:16}};},
    abort(token,encoder){const r=record(token);if(!['prepared','encoded','failed'].includes(r.phase)||r.encoder&&r.encoder!==encoder)
      throw Error('cascade reflection admission abort requires unsubmitted encoder');r.phase='aborted';active=null;},
    async retire(token,proof){const r=record(token);if(!['encoded','retirement-failed'].includes(r.phase)||!proof||typeof proof.then!=='function')
      throw Error('cascade reflection admission retirement proof required');r.phase='retiring';
      try{await proof;r.phase='retired';active=null;}catch(error){r.phase='retirement-failed';throw error;}},
    async dispose(){closed=true;if(disposed)return;if(active)throw Error('retire cascade reflection admission before disposal');
      await device.queue.onSubmittedWorkDone();await wavefront?.dispose();destroy();disposed=true;},
  });
}

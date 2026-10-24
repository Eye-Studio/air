import {createWorldRayEndpointPass} from './world-ray-endpoint-pass.mjs';
import {waterWavePrepareSource,createWaterWaveClearanceSource,waterWaveResolveSource,
  WATER_WAVE_CHILD_BYTES,WATER_WAVE_RADIANCE_BYTES} from '../shaders/webgpu/water-wave-continuation.mjs';
import {createWaterChildWorkSource} from '../shaders/webgpu/water-child-work.mjs';
import {createCompactWaterChildSource,createWaterChildReferenceSource,createSplitWaterChildSources} from '../shaders/webgpu/water-child-variants.mjs';

/** One extra dielectric boundary, two bounded opaque-direct children. No sky
 * completion, recursive water bounce, global-medium or exact-world certificate.
 * Child LOCAL clearance uses the retained UV enclosure, not midpoint launches. */
export async function createWaterWaveContinuation(device,{capacity,foldedSurface=false,skyContinuation=false,workDiagnostics=false,
  clearanceMode='original',compareClearance=false,endpointStages,sceneLayout,signal,onCompileEvent,
  createEndpointOwner=createWorldRayEndpointPass}={}){
  const childCount=capacity*2;
  if(typeof skyContinuation!=='boolean')throw TypeError('water wave sky continuation');
  if(typeof workDiagnostics!=='boolean')throw TypeError('water child work diagnostics');
  if(!['original','compact','split'].includes(clearanceMode)||typeof compareClearance!=='boolean'
    ||compareClearance&&(clearanceMode==='original'||workDiagnostics))throw TypeError('water child clearance modes');
  if(!Number.isSafeInteger(capacity)||capacity<1||childCount>1048576
    ||childCount*176>(device.limits?.maxStorageBufferBindingSize??134217728)
    ||childCount*176>(device.limits?.maxBufferSize??268435456)
    ||Math.ceil(childCount/32)>(device.limits?.maxComputeWorkgroupsPerDimension??65535))throw RangeError('wave continuation capacity');
  const owned=[];let endpoints,active=null,closed=false,disposed=false;
  const checkSignal=()=>{if(signal?.aborted)throw signal.reason??Error('water wave continuation cancelled');};
  async function compile(code,entryPoint){
    checkSignal();
    const start=performance.now();
    const report=(state,error)=>{try{onCompileEvent?.({passId:entryPoint,stage:'pipeline',state,startedAtMs:start,
      timestampMs:performance.now(),elapsedMs:performance.now()-start,...(error?{error:String(error.message??error)}:{})})?.catch?.(()=>{});}catch{}};
    report('running');device.pushErrorScope('validation');let pending,module;
    try{module=device.createShaderModule({label:entryPoint,code});pending=device.createComputePipelineAsync({layout:'auto',compute:{module,entryPoint}});}
    catch(error){await Promise.allSettled([pending,device.popErrorScope()]);report('error',error);throw error;}
    const results=await Promise.allSettled([pending,device.popErrorScope(),module.getCompilationInfo?.()??{messages:[]}]),failure=results.find(r=>r.status==='rejected');
    const messages=results[2].status==='fulfilled'?results[2].value.messages.filter(m=>m.type==='error'):[];
    const error=messages.length?Error(messages.map(m=>`${entryPoint}:${m.lineNum}:${m.linePos} ${m.message}`).join('\n')):failure?.reason??results[1].value;
    if(failure||error){report('error',error);throw error??Error('wave pipeline failed');}
    report('ready');checkSignal();return results[0].value;
  }
  const prep=await compile(waterWavePrepareSource,'waterWavePrepareMain');
  const split=clearanceMode==='split'?createSplitWaterChildSources({foldedSurface,skyContinuation}):null;
  const query=await compile(split?.query??(clearanceMode==='compact'?createCompactWaterChildSource:createWaterWaveClearanceSource)({foldedSurface,skyContinuation}),
    split?'waterWaveClearanceQueryMain':'waterWaveClearanceMain');
  const apply=split?await compile(split.apply,'waterWaveClearanceApplyMain'):null;
  const reference=compareClearance?await compile(createWaterChildReferenceSource({foldedSurface,skyContinuation}),'waterWaveClearanceReferenceMain'):null;
  const diagnostic=workDiagnostics?await compile(createWaterChildWorkSource({foldedSurface,skyContinuation}),'waterWaveClearanceWorkMain'):null;
  const finish=await compile(waterWaveResolveSource,'waterWaveResolveMain');
  const allocate=(label,size,usage)=>{const b=device.createBuffer({label,size,usage});owned.push(b);return b;};
  const destroy=()=>{while(owned.length){owned[0].destroy();owned.shift();}};
  let children,requests,radiance,parameters,workCopy,referenceCopy;
  try{
    endpoints=await createEndpointOwner(device,{stages:endpointStages,sceneLayout,capacity:childCount,gpuRequests:true,background:skyContinuation,signal,onCompileEvent});
    device.pushErrorScope('validation');
    try{
      children=allocate('water wave optical children',childCount*WATER_WAVE_CHILD_BYTES,128|4);
      if(diagnostic)workCopy=allocate('water child work diagnostic COPY',childCount*WATER_WAVE_CHILD_BYTES,128|4|8);
      if(reference)referenceCopy=allocate('water child compact reference COPY',childCount*WATER_WAVE_CHILD_BYTES,128|4|8);
      requests=allocate('water wave child world requests',childCount*48,128);
      radiance=allocate('water wave material radiance',capacity*WATER_WAVE_RADIANCE_BYTES,128|4);
      parameters=allocate('water wave optical parameters',32,64|8);
    }catch(error){await device.popErrorScope();throw error;}
    const error=await device.popErrorScope();if(error)throw error;
  }catch(error){await endpoints?.dispose();destroy();throw error;}
  const b=(binding,buffer,size=buffer.size)=>({binding,resource:{buffer,size}});
  const group=(p,i,entries)=>device.createBindGroup({layout:p.getBindGroupLayout(i),entries});
  const same=t=>{if(!active||active.token!==t)throw Error('foreign water wave continuation');return active;};
  function pass(encoder,label,p,groups,count){const v=encoder.beginComputePass({label});try{
    v.setPipeline(p);groups.forEach((g,i)=>v.setBindGroup(i,g));v.dispatchWorkgroups(count);
  }finally{v.end();}}
  return Object.freeze({
    encode(encoder,{producer,geometryToken,admission,frameBuffer,optical,sceneBindGroup}={}){
      if(closed||active)throw Error('water wave continuation busy or closed');
      if(typeof producer?.getBinding!=='function'||!geometryToken||!sceneBindGroup||frameBuffer?.size!==240
        ||admission?.count!==capacity||admission?.size!==capacity*96||admission?.waveHits?.size!==capacity*96
        ||admission?.support?.size!==48||admission?.expected?.size!==16||admission?.mesh?.size!==16
        ||!Number.isInteger(admission?.queueOwner)||admission.queueOwner<1||!Number.isInteger(admission?.queueSerial)||admission.queueSerial<1
        ||!optical||optical.length!==4||!Array.from(optical).every(Number.isFinite)||optical[3]<=1||Array.from(optical).slice(0,3).some(v=>v<0))
        throw Error('water wave continuation inputs');
      const geometry=producer.getBinding(geometryToken),held=[geometry.vertices,geometry.basePositions,geometry.indices,geometry.visibilityNodes,geometry.visibilityInfo];
      if(!!geometry.foldedSurface!==foldedSurface||held.some(v=>!v))throw Error('water wave continuation geometry');
      const token=Object.freeze({owner:admission.queueOwner,serial:admission.queueSerial,count:capacity});
      const r={token,encoder,producer,geometryToken,held,phase:'encoding'};active=r;
      try{
        const values=new Float32Array(8);values.set(optical);device.queue.writeBuffer(parameters,0,values);
        const input=group(prep,0,[b(0,admission.buffer,admission.size),b(1,admission.waveHits.buffer,admission.waveHits.size),
          b(2,frameBuffer),b(3,children),b(4,requests),b(5,parameters)]);
        pass(encoder,'water wave dielectric children',prep,[input],Math.ceil(childCount/64));
        r.endpointToken=endpoints.encodeGpu(encoder,{sceneBindGroup,requestToken:token,requestOwner:{getBinding(e,t){
          if(e!==encoder||t!==token||active!==r||r.phase!=='encoding')throw Error('water wave child request lease');
          const current=producer.getBinding(geometryToken);
          if([current.vertices,current.basePositions,current.indices,current.visibilityNodes,current.visibilityInfo].some((v,i)=>v!==held[i]))throw Error('water wave geometry lease changed');
          return {buffer:requests,size:childCount*48,count:childCount,owner:token.owner,serial:token.serial};
        }}});
        const endpoint=endpoints.getBinding(encoder,r.endpointToken);
        const words=new Uint32Array(values.buffer);words.set([endpoint.owner,endpoint.serial,endpoint.count,0],4);
        device.queue.writeBuffer(parameters,0,values);
        const mesh=group(query,0,[b(0,held[0]),b(1,held[1]),b(2,admission.mesh.buffer,16),b(4,held[2])]);
        const tree=group(query,1,[b(0,held[3]),b(1,held[0]),b(2,held[2]),b(3,held[4])]);
        const output=group(query,2,[b(0,children),b(1,admission.support.buffer,48),b(2,admission.expected.buffer,16),b(3,endpoint.buffer,endpoint.size),b(4,parameters)]);
        if(diagnostic)encoder.copyBufferToBuffer(children,0,workCopy,0,childCount*WATER_WAVE_CHILD_BYTES);
        if(reference)encoder.copyBufferToBuffer(children,0,referenceCopy,0,childCount*WATER_WAVE_CHILD_BYTES);
        pass(encoder,'water wave child interval clearance',query,[mesh,tree,output],Math.ceil(childCount/32));
        if(apply){
          const mesh=group(apply,0,[b(0,held[0]),b(1,held[1]),b(2,admission.mesh.buffer,16),b(4,held[2])]);
          const tree=group(apply,1,[b(0,held[3]),b(1,held[0]),b(2,held[2]),b(3,held[4])]);
          const output=group(apply,2,[b(0,children),b(1,admission.support.buffer,48),b(2,admission.expected.buffer,16),b(3,endpoint.buffer,endpoint.size),b(4,parameters)]);
          pass(encoder,'water wave child RGB application',apply,[mesh,tree,output],Math.ceil(childCount/32));
        }
        if(reference){
          const mesh=group(reference,0,[b(0,held[0]),b(1,held[1]),b(2,admission.mesh.buffer,16),b(4,held[2])]);
          const tree=group(reference,1,[b(0,held[3]),b(1,held[0]),b(2,held[2]),b(3,held[4])]);
          const output=group(reference,2,[b(0,referenceCopy),b(1,admission.support.buffer,48),b(2,admission.expected.buffer,16),b(3,endpoint.buffer,endpoint.size),b(4,parameters)]);
          pass(encoder,'water wave child compact reference COPY',reference,[mesh,tree,output],Math.ceil(childCount/32));
        }
        if(diagnostic){
          const mesh=group(diagnostic,0,[b(0,held[0]),b(1,held[1]),b(2,admission.mesh.buffer,16),b(4,held[2])]);
          const tree=group(diagnostic,1,[b(0,held[3]),b(1,held[0]),b(2,held[2]),b(3,held[4])]);
          const output=group(diagnostic,2,[b(0,workCopy),b(1,admission.support.buffer,48),b(2,admission.expected.buffer,16),b(3,endpoint.buffer,endpoint.size),b(4,parameters)]);
          pass(encoder,'water wave child work diagnostic COPY',diagnostic,[mesh,tree,output],Math.ceil(childCount/32));
        }
        const resolve=group(finish,0,[b(0,children),b(1,radiance),b(2,admission.expected.buffer,16)]);
        pass(encoder,'water wave material resolution',finish,[resolve],Math.ceil(capacity/64));
        r.phase='encoded';return token;
      }catch(error){r.phase='failed';closed=true;throw error;}
    },
    getBinding(encoder,token){const r=same(token);if(r.phase!=='encoded'||r.encoder!==encoder)throw Error('water wave matching encoder required');
      return {buffer:radiance,size:capacity*WATER_WAVE_RADIANCE_BYTES,count:capacity,
        children:{buffer:children,size:childCount*WATER_WAVE_CHILD_BYTES,stride:WATER_WAVE_CHILD_BYTES,
          ...(workCopy?{work:{buffer:workCopy,size:childCount*WATER_WAVE_CHILD_BYTES}}:{}),
          ...(referenceCopy?{reference:{buffer:referenceCopy,size:childCount*WATER_WAVE_CHILD_BYTES}}:{})}};},
    abort(token,encoder){const r=same(token);if(r.encoder!==encoder||!['encoded','failed'].includes(r.phase))throw Error('water wave abort requires original unsubmitted encoder');
      if(r.endpointToken)endpoints.abandon(r.endpointToken,encoder);active=null;},
    discardUnsubmitted(encoder){const r=active;if(!r)return;
      if(r.encoder!==encoder||!['encoded','failed'].includes(r.phase))throw Error('water wave discard requires original unsubmitted encoder');
      if(r.endpointToken)endpoints.abandon(r.endpointToken,encoder);active=null;},
    retire(token,{validation,done}){const r=same(token);if(r.phase!=='encoded')throw Error('water wave retirement requires encoded frame');
      const job=endpoints.submitted(r.endpointToken,{validation,done});r.phase='submitted';
      r.done=job.then(()=>{r.phase='retired';active=null;},error=>{r.phase='retirement-failed';closed=true;throw error;});r.done.catch(()=>{});return r.done;},
    async dispose(){closed=true;if(disposed)return;
      if(active&&active.phase!=='retirement-failed'&&active.phase!=='submitted')throw Error('retire water wave continuation before disposal');
      if(active?.done)await active.done.catch(()=>{});
      await endpoints.dispose();await device.queue.onSubmittedWorkDone();destroy();active=null;disposed=true;},
  });
}

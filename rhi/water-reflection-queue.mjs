import {WORLD_RAY_QUEUE_HEADER_BYTES as HEADER,WORLD_RAY_QUEUE_RECORD_BYTES as STRIDE} from '../engine/render/world-ray-queue-contract.mjs';
import {waterReflectionQueueResolveSource,waterReflectionQueueCompactSource,createWaterReflectionQueueCompactSource} from '../shaders/webgpu/water-reflection-queue.mjs';
import {createWorldRayEndpointPass} from './world-ray-endpoint-pass.mjs';
import {WORLD_RAY_GPU_REQUEST_BYTES} from '../engine/render/world-ray-endpoint-source.mjs';
import {waterReflectionEndpointRequestsSource,waterReflectionEndpointResolveSource,createWaterReflectionEndpointResolveSource} from '../shaders/webgpu/water-reflection-endpoints.mjs';
import {createCascadeReflectionAdmission} from './water-cascade-reflection-admission.mjs';
import {createWaterWaveContinuation} from './water-wave-continuation.mjs';
import {summarizeTriangleTraversal} from '../engine/water/traversal-work-profile.mjs';
import {compareWavefrontHits} from '../engine/water/nearest-wavefront-compare.mjs';
import {summarizeChildTraversalWork} from '../engine/water/child-work-profile.mjs';
import {compareChildClearance as compareChildClearanceRecords} from '../engine/water/child-clearance-compare.mjs';

let nextOwner=1;
export async function createWaterReflectionQueue(device,{source,sceneLayout,endpointStages,signal,onCompileEvent,
  triangleWitness=false,foldedSurface=false,waveContinuation=false,skyContinuation=false,workDiagnostics=false,
  wavefrontNearest=false,wavefrontCompare=false,wavefrontCandidateCapacity,childWorkDiagnostics=false,
  childClearanceMode='original',compareChildClearance=false,createAdmissionOwner=createCascadeReflectionAdmission,createWaveOwner=createWaterWaveContinuation,
  createEndpointOwner=createWorldRayEndpointPass,capacity=32768,format='rgba16float'}={}){
  if(typeof triangleWitness!=='boolean'||typeof foldedSurface!=='boolean'||triangleWitness&&!endpointStages)
    throw TypeError('triangle reflection witnesses require world endpoints');
  if(typeof waveContinuation!=='boolean'||waveContinuation&&!triangleWitness)throw TypeError('wave continuation requires triangle witnesses');
  if(typeof skyContinuation!=='boolean'||skyContinuation&&!waveContinuation)throw TypeError('sky continuation requires wave continuation');
  if(typeof childWorkDiagnostics!=='boolean'||childWorkDiagnostics&&!waveContinuation)throw TypeError('child work diagnostics require wave continuation');
  if(!['original','compact','split'].includes(childClearanceMode)||childClearanceMode!=='original'&&!waveContinuation||typeof compareChildClearance!=='boolean'
    ||compareChildClearance&&(childClearanceMode==='original'||childWorkDiagnostics))throw TypeError('child clearance modes');
  if(typeof workDiagnostics!=='boolean'||workDiagnostics&&!triangleWitness)throw TypeError('nearest work diagnostics require triangle witnesses');
  if(typeof wavefrontNearest!=='boolean'||typeof wavefrontCompare!=='boolean'||wavefrontNearest&&!triangleWitness
    ||wavefrontCompare&&!wavefrontNearest||wavefrontNearest&&workDiagnostics
    ||wavefrontCandidateCapacity!==undefined&&!wavefrontNearest)throw TypeError('wavefront reflection modes');
  if(!Number.isSafeInteger(capacity)||capacity<1||capacity>1048576
    ||HEADER+capacity*STRIDE>(device.limits?.maxStorageBufferBindingSize??134217728)
    ||HEADER+capacity*STRIDE>(device.limits?.maxBufferSize??268435456)
    ||Math.ceil(capacity/64)>(device.limits?.maxComputeWorkgroupsPerDimension??65535)
    ||format!=='rgba16float')throw RangeError('Water reflection queue capacity/format');
  if(nextOwner>0xffffffff)throw Error('Water reflection queue owner exhausted');
  const owner=nextOwner++,owned=[],textures=new Set(),reads=new Set(),pendingReadbacks=new Set();
  // Only radiance retrieval changes here. The existing single-interface water
  // approximation does not become a certified water-segment traversal.
  const endpoints=endpointStages?await createEndpointOwner(device,{stages:endpointStages,sceneLayout,
    capacity,signal,onCompileEvent,gpuRequests:true}):null;
  let admission,wave;
  try{
    if(triangleWitness)admission=await createAdmissionOwner(device,{capacity,foldedSurface,onCompileEvent,...(workDiagnostics?{workDiagnostics:true}:{}),
      ...(wavefrontNearest?{wavefrontNearest:true,wavefrontCompare,...(wavefrontCandidateCapacity!==undefined?{wavefrontCandidateCapacity}:{})}:{})});
    if(waveContinuation)wave=await createWaveOwner(device,{capacity,foldedSurface,skyContinuation,endpointStages,sceneLayout,signal,onCompileEvent,
      ...(childWorkDiagnostics?{workDiagnostics:true}:{}),...(childClearanceMode!=='original'?{clearanceMode:childClearanceMode,compareClearance:compareChildClearance}:{})});
  }catch(error){await wave?.dispose();await admission?.dispose();await endpoints?.dispose();throw error;}
  const stopChildren=async()=>{await wave?.dispose();await admission?.dispose();await endpoints?.dispose();};
    let active=null,serial=0,closed=false,lost=false,disposal=null,latestFrame=null,latestAdmission=null,latestWave=null,latestDone=null;
  if(device.lost)Promise.resolve(device.lost).then(()=>{closed=true;lost=true;},()=>{});
  const allocate=(descriptor)=>{const value=device.createBuffer(descriptor);owned.push(value);return value;};
  device.pushErrorScope('validation');
  const compilation=[];
  try{
    const layout=endpoints?null:device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'storage',minBindingSize:HEADER+STRIDE}}]});
    compilation.push(device.createComputePipelineAsync({label:'water unresolved scene geometry',
        layout:endpoints?'auto':device.createPipelineLayout({bindGroupLayouts:[sceneLayout,layout]}),
        compute:{module:device.createShaderModule({code:endpoints?waterReflectionEndpointRequestsSource:source,label:'water unresolved scene geometry'}),
          entryPoint:endpoints?'waterReflectionEndpointRequestsMain':'queuedWorldRayQueryMain'}}));
    const resolveSource=triangleWitness?createWaterReflectionEndpointResolveSource({admission:true,waveContinuation})
      :endpoints?waterReflectionEndpointResolveSource:waterReflectionQueueResolveSource;
    compilation.push(device.createRenderPipelineAsync({label:'water reflection HDR correction',layout:'auto',
        vertex:{module:device.createShaderModule({code:resolveSource}),entryPoint:endpoints?'waterReflectionEndpointResolveVS':'waterReflectionResolveVS'},
        fragment:{module:device.createShaderModule({code:resolveSource}),entryPoint:endpoints?'waterReflectionEndpointResolveFS':'waterReflectionResolveFS',
          targets:[{format,writeMask:7,blend:{color:{operation:'add',srcFactor:'one',dstFactor:'one'},alpha:{operation:'add',srcFactor:'zero',dstFactor:'one'}}}]},
        primitive:{topology:'triangle-list',cullMode:'none'}}));
    compilation.push(device.createComputePipelineAsync({label:'water reflection request compaction',layout:'auto',
      compute:{module:device.createShaderModule({code:triangleWitness?createWaterReflectionQueueCompactSource({triangleWitness:true}):waterReflectionQueueCompactSource}),entryPoint:'waterReflectionCompactMain'}}));
  }catch(error){await Promise.allSettled([...compilation,device.popErrorScope()]);await stopChildren();throw error;}
  const validation=device.popErrorScope();
  const results=await Promise.allSettled([...compilation,validation]);
  for(const item of results)if(item.status==='rejected'){await stopChildren();throw item.reason;}
  if(results[3].value){await stopChildren();throw results[3].value;}
  const [query,resolve,compact]=results.map(r=>r.value);
  let queue,frame,queryBinding,endpointRequests,endpointExpected,witnessMesh;
  device.pushErrorScope('validation');
  try{
    queue=allocate({label:'water sparse reflection queue',size:HEADER+capacity*STRIDE,usage:128|8|4});
    frame=allocate({label:'water reflection frame',size:240,usage:64|8});
    if(triangleWitness)witnessMesh=allocate({label:'water reflection witness mesh',size:16,usage:64|8});
    if(endpoints){
      endpointRequests=allocate({label:'water reflected world requests',size:capacity*WORLD_RAY_GPU_REQUEST_BYTES,usage:128});
      endpointExpected=allocate({label:'water reflected endpoint identity',size:16,usage:64|8});
      queryBinding=device.createBindGroup({layout:query.getBindGroupLayout(0),entries:[
        {binding:0,resource:{buffer:queue}},{binding:1,resource:{buffer:frame}},{binding:2,resource:{buffer:endpointRequests}}]});
    }else queryBinding=device.createBindGroup({layout:query.getBindGroupLayout(1),entries:[{binding:0,resource:{buffer:queue}}]});
  }catch(error){try{await device.popErrorScope();}finally{await stopChildren();for(const b of owned)b.destroy();}throw error;}
  try{const error=await device.popErrorScope();if(error)throw error;}
  catch(error){await stopChildren();for(const b of owned)b.destroy();throw error;}
  let requestTextures=null,requestWidth=0,requestHeight=0,compactBinding=null,compactMetric=null,resolveResources=null,resolveBinding=null,cachePipeline=null,cacheBinding=null;
  function requireFrame(token){if(!active||active.token!==token)throw Error('Foreign water reflection frame');return active;}
  function beginFrame(token,{normalToRender,viewProjection,inverseViewProjection,originToRender,eye,tolerance,width,height,maxDistance,producer,geometryToken,waterOptics}={}){
    if(closed||active)throw Error('Water reflection queue busy or closed');
    if(serial===0xffffffff)throw Error('Water reflection serial exhausted');
    if(wave&&(!waterOptics||waterOptics.length!==4||!Array.from(waterOptics).every(Number.isFinite)||waterOptics[3]<=1||Array.from(waterOptics).slice(0,3).some(v=>v<0)))
      throw Error('water wave optics required');
    let geometry;
    if(triangleWitness){
      geometry=producer?.getBinding?.(geometryToken);
      if(!geometry||!!geometry.foldedSurface!==foldedSurface||!geometry.basePositions||!geometry.indices||!geometry.vertices
        ||!Array.isArray(geometryToken?.meshCenter))throw Error('Water reflection witness requires accepted geometry');
      compactBinding=null;
    }
    for(const [value,length] of [[normalToRender,16],[viewProjection,16],[inverseViewProjection,16],[originToRender,3],[eye,3]]){
      if(!value||value.length!==length||!Array.from(value).every(v=>typeof v==='number'&&Number.isFinite(v)&&Number.isFinite(Math.fround(v))))throw RangeError('Water reflection frame vectors');
    }
    if(![width,height].every(v=>Number.isSafeInteger(v)&&v>0&&v<=Math.min(32768,device.limits?.maxTextureDimension2D??8192))||!Number.isFinite(tolerance)||tolerance<=0
      ||!Number.isFinite(maxDistance)||maxDistance<=0||!Number.isFinite(Math.fround(maxDistance))
      ||Math.ceil(width*height/64)>(device.limits?.maxComputeWorkgroupsPerDimension??65535))throw RangeError('Water reflection frame extent');
    if(width!==requestWidth||height!==requestHeight){
      if(requestTextures)for(const texture of requestTextures){texture.destroy();textures.delete(texture);}
      requestTextures=[];
      try{
        for(let i=0;i<(triangleWitness?3:2);i++){
          const texture=device.createTexture({label:'water reflection request',size:[width,height],format:i===0?'rgba32float':'rgba32uint',usage:4|16});
          textures.add(texture);requestTextures.push(texture);
        }
      }catch(error){closed=true;throw error;}
      requestWidth=width;requestHeight=height;compactBinding=null;cachePipeline=null;
    }
    const values=new Float32Array(60),words=new Uint32Array(values.buffer);
    values.set(normalToRender);values.set(viewProjection,16);values.set(originToRender,32);values[35]=maxDistance;
    values.set(eye,36);values[39]=tolerance;values.set(inverseViewProjection,44);
    serial++;words.set([width,height,serial,owner],40);
    const header=new Uint32Array([0,0,capacity,serial,width,height,owner,1]);
    active={token,phase:'prepared',serial,producer,geometryToken,geometry,waterOptics:waterOptics?Float32Array.from(waterOptics):null};latestFrame=values;
    try{device.queue.writeBuffer(queue,0,header);device.queue.writeBuffer(frame,0,values);}
    catch(error){closed=true;throw error;}
  }
  function getRequestTargets(token){requireFrame(token);return requestTextures.map(texture=>texture.createView());}
  function getCacheBinding(token,pipeline){
    requireFrame(token);
    if(cachePipeline!==pipeline){cacheBinding=device.createBindGroup({layout:pipeline.getBindGroupLayout(3),entries:[
      {binding:0,resource:requestTextures[1].createView()}]});cachePipeline=pipeline;}
    return cacheBinding;
  }
  function encodeResolve(token,encoder,{sceneBindGroup,colorTexture,metricTexture,dryColor,dryDistance,planes,enabled=true}={}){
    const record=requireFrame(token);if(record.phase!=='prepared'||closed)throw Error('Water reflection frame already encoded or closed');
    if(typeof enabled!=='boolean')throw TypeError('Water reflection enable flag');
    if(!enabled){record.phase='encoded';return;}
    const resources=endpoints?[colorTexture,metricTexture]:[colorTexture,metricTexture,dryColor,dryDistance,planes];
    if(resources.some(v=>!v)||colorTexture===metricTexture||colorTexture===dryColor||colorTexture===dryDistance)throw Error('Water reflection attachment alias');
    if(!endpoints&&(!resolveResources||resources.some((v,i)=>v!==resolveResources[i]))){
      resolveBinding=device.createBindGroup({layout:resolve.getBindGroupLayout(0),entries:[
        {binding:0,resource:{buffer:queue}},{binding:1,resource:{buffer:frame}},
        {binding:2,resource:dryColor.createView()},{binding:3,resource:dryDistance.createView()},
        {binding:4,resource:metricTexture.createView()},{binding:5,resource:{buffer:planes}}]});
      resolveResources=resources;
    }
    record.phase='encoded';record.encoder=encoder;
    if(!compactBinding||compactMetric!==metricTexture){
      let witnessEntries=[];
      if(triangleWitness){
        const g=record.producer.getBinding(record.geometryToken);
        if(['vertices','basePositions','indices'].some(k=>g[k]!==record.geometry[k]))throw Error('Water reflection witness lease changed');
        const data=new ArrayBuffer(16);new Float32Array(data).set(record.geometryToken.meshCenter);new Uint32Array(data)[2]=g.vertexCount;
        device.queue.writeBuffer(witnessMesh,0,data);
        witnessEntries=[{binding:5,resource:requestTextures[2].createView()},
          ...[[6,g.vertices],[7,g.basePositions],[8,witnessMesh],[9,g.indices]].map(([binding,buffer])=>({binding,resource:{buffer}}))];
      }
      compactBinding=device.createBindGroup({layout:compact.getBindGroupLayout(0),entries:[
        {binding:0,resource:{buffer:queue}},{binding:1,resource:{buffer:frame}},
        {binding:2,resource:requestTextures[0].createView()},{binding:3,resource:requestTextures[1].createView()},
        {binding:4,resource:metricTexture.createView()},...witnessEntries]});compactMetric=metricTexture;
    }
    const pack=encoder.beginComputePass({label:'water reflection request compaction'});
    pack.setPipeline(compact);pack.setBindGroup(0,compactBinding);
    pack.dispatchWorkgroups(Math.ceil(requestWidth*requestHeight/64));pack.end();
    const compute=encoder.beginComputePass({label:'water unresolved scene geometry'});
    compute.setPipeline(query);
    if(endpoints)compute.setBindGroup(0,queryBinding);
    else{compute.setBindGroup(0,sceneBindGroup);compute.setBindGroup(1,queryBinding);}
    compute.dispatchWorkgroups(Math.ceil(capacity/64));compute.end();
    if(endpoints){
      try{record.endpointToken=endpoints.encodeGpu(encoder,{sceneBindGroup,requestToken:token,
        requestOwner:{getBinding(e,t){
          if(e!==encoder||t!==token||requireFrame(t)!==record||record.phase!=='encoded')throw Error('Water reflected request lease changed');
          return {buffer:endpointRequests,size:capacity*WORLD_RAY_GPU_REQUEST_BYTES,count:capacity,owner,serial:record.serial};
        }}});}catch(error){closed=true;throw error;}
      const binding=endpoints.getBinding(encoder,record.endpointToken);
      device.queue.writeBuffer(endpointExpected,0,Uint32Array.of(binding.owner,binding.serial,binding.count,0));
      let admissionEntries=[];
      if(admission){
        try{
          record.admissionToken=admission.prepare({producer:record.producer,geometryToken:record.geometryToken,
            queueOwner:owner,queueSerial:record.serial,queueBuffer:queue,frameBuffer:frame,endpointBinding:binding,endpointExpected,
            directions:requestTextures[0],witness:requestTextures[2]});
          admission.encode(encoder,record.admissionToken);
          const admitted=admission.getBinding(encoder,record.admissionToken);
          latestAdmission=admitted;
          admissionEntries=[{binding:5,resource:{buffer:admitted.buffer,size:admitted.size}}];
          if(wave){
            record.waveStarted=true;
            record.waveToken=wave.encode(encoder,{producer:record.producer,geometryToken:record.geometryToken,admission:admitted,
              frameBuffer:frame,optical:record.waterOptics,sceneBindGroup});
            const material=wave.getBinding(encoder,record.waveToken);
            latestWave=material;
            admissionEntries.push({binding:6,resource:{buffer:material.buffer,size:material.size}});
          }
        }catch(error){closed=true;throw error;}
      }
      resolveBinding=device.createBindGroup({layout:resolve.getBindGroupLayout(0),entries:[
        {binding:0,resource:{buffer:queue}},{binding:1,resource:{buffer:frame}},
        {binding:2,resource:metricTexture.createView()},{binding:3,resource:{buffer:binding.buffer,size:binding.size}},
        {binding:4,resource:{buffer:endpointExpected}},...admissionEntries]});
    }
    const pass=encoder.beginRenderPass({label:'water reflection HDR correction',colorAttachments:[{view:colorTexture.createView(),loadOp:'load',storeOp:'store'}]});
    pass.setPipeline(resolve);pass.setBindGroup(0,resolveBinding);pass.draw(6,capacity);pass.end();
  }
  function abortFrame(token){const record=requireFrame(token);if(record.phase==='submitted')throw Error('Cannot abort submitted water reflection frame');
    if(record.waveStarted)wave.discardUnsubmitted(record.encoder);
    if(record.admissionToken)admission.abort(record.admissionToken,record.encoder);
    if(record.endpointToken)endpoints.abandon(record.endpointToken,record.encoder);active=null;}
  function retireFrame(token,{validation,done}={}){
    const record=requireFrame(token);if(record.phase!=='encoded'||![validation,done].every(v=>v&&typeof v.then==='function'))throw Error('Water reflection retirement gates required');
    record.phase='submitted';
    const endpointDone=record.endpointToken?endpoints.submitted(record.endpointToken,{validation,done}):Promise.resolve();
    const waveDone=record.waveToken?wave.retire(record.waveToken,{validation,done}):Promise.resolve();
    const admitted=record.admissionToken?admission.retire(record.admissionToken,Promise.all([validation,done,endpointDone,waveDone])):Promise.resolve();
    record.done=Promise.allSettled([validation,done,endpointDone,admitted,waveDone]).then(([check,fence,endpoint,local,child])=>{
      if(fence.status==='rejected'){closed=true;throw fence.reason;}
      if(endpoint.status==='rejected'){closed=true;throw endpoint.reason;}
      if(local.status==='rejected'){closed=true;throw local.reason;}
      if(child.status==='rejected'){closed=true;throw child.reason;}
      active=null;
      if(check.status==='rejected')throw check.reason;
      if(check.value)throw check.value;
      if(lost)throw Error('Water reflection device lost');
    });
    latestDone=record.done;record.done.catch(()=>{});return record.done;
  }
  function inspect({x=.5,y=.5}={}){
    if(closed||serial===0||active&&active.phase!=='submitted')throw Error('Water reflection inspection requires a submitted queue');
    if(![x,y].every(v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<1))throw RangeError('Water reflection inspection coordinates');
    const frameSnapshot=latestFrame,admissionSnapshot=latestAdmission,materialSnapshot=latestWave,producerDone=active?.done??latestDone;
    const queueBytes=HEADER+capacity*STRIDE;
    const waveSnapshot=admissionSnapshot?.waveHits,waveOffset=queueBytes+(admissionSnapshot?.size??0);
    const materialOffset=waveOffset+(waveSnapshot?.size??0),childrenOffset=materialOffset+(materialSnapshot?.size??0);
    const referenceOffset=childrenOffset+(materialSnapshot?.children?.size??0),wavefrontOffset=referenceOffset+(waveSnapshot?.reference?.size??0);
    const childWork=materialSnapshot?.children?.work,childWorkOffset=wavefrontOffset+(waveSnapshot?.wavefront?.size??0);
    const childReference=materialSnapshot?.children?.reference,childReferenceOffset=childWorkOffset+(childWork?.size??0);
    const job=(async()=>{
      let staging,open=false,submitted=false,fence,checked,mapped=false;
      try{
        device.pushErrorScope('validation');open=true;
        staging=device.createBuffer({label:'water reflection QA readback',size:childReferenceOffset+(childReference?.size??0),usage:1|8});
        pendingReadbacks.add(staging);
        const encoder=device.createCommandEncoder({label:'water reflection QA copy'});
        encoder.copyBufferToBuffer(queue,0,staging,0,queueBytes);
        if(admissionSnapshot)encoder.copyBufferToBuffer(admissionSnapshot.buffer,0,staging,queueBytes,admissionSnapshot.size);
        if(waveSnapshot)encoder.copyBufferToBuffer(waveSnapshot.buffer,0,staging,waveOffset,waveSnapshot.size);
        if(waveSnapshot?.reference)encoder.copyBufferToBuffer(waveSnapshot.reference.buffer,0,staging,referenceOffset,waveSnapshot.reference.size);
        if(waveSnapshot?.wavefront)encoder.copyBufferToBuffer(waveSnapshot.wavefront.buffer,0,staging,wavefrontOffset,waveSnapshot.wavefront.size);
        if(childWork)encoder.copyBufferToBuffer(childWork.buffer,0,staging,childWorkOffset,childWork.size);
        if(childReference)encoder.copyBufferToBuffer(childReference.buffer,0,staging,childReferenceOffset,childReference.size);
        if(materialSnapshot){
          encoder.copyBufferToBuffer(materialSnapshot.buffer,0,staging,materialOffset,materialSnapshot.size);
          encoder.copyBufferToBuffer(materialSnapshot.children.buffer,0,staging,childrenOffset,materialSnapshot.children.size);
        }
        device.queue.submit([encoder.finish()]);submitted=true;
        try{fence=Promise.resolve(device.queue.onSubmittedWorkDone());}catch(error){fence=Promise.reject(error);}
        checked=device.popErrorScope();open=false;
        const gates=await Promise.allSettled([checked,fence]);
        if(gates[1].status==='rejected')throw gates[1].reason;
        if(gates[0].status==='rejected')throw gates[0].reason;
        if(gates[0].value)throw gates[0].value;
        // A successful copy cannot accept a failed producer validation scope.
        await producerDone;
        await staging.mapAsync(1);mapped=true;
        const raw=staging.getMappedRange().slice(0);staging.unmap();mapped=false;
        const u=new Uint32Array(raw),f=new Float32Array(raw),counts={},records=[],sampledRequests=[],admittedRequests=[],backgroundRequests=[],unresolvedRequests=[],localAdmissionCounts={},waveMaterialCounts={},waveChildCounts={},traversalRecords=[];
        if(endpoints&&(u[3]!==new Uint32Array(frameSnapshot.buffer)[42]||u[6]!==new Uint32Array(frameSnapshot.buffer)[43]))
          throw Error('Water reflection inspection frame mismatch');
        const count=Math.min(u[0],u[2],capacity),pixel=[Math.floor(x*u[4]),Math.floor(y*u[5])],flat=pixel[1]*u[4]+pixel[0];
        for(let i=0;i<count;i++){
          const offset=8+i*24,status=u[offset+12];counts[status]=(counts[status]??0)+1;
          let localAdmission;
          if(admissionSnapshot){
            const at=queueBytes/4+i*24;
            if(u[at+20]!==u[6]||u[at+21]!==u[3]||u[at+22]!==i+1)throw Error('Water reflection admission inspection frame mismatch');
            localAdmission={endpointCandidate:u[at+19]===1,status:u[at+23],triangle:u[at]};
            if(waveSnapshot){
              const hit=waveOffset/4+i*24;
              if(u[hit]!==u[6]||u[hit+1]!==u[3]||u[hit+2]!==i+1||u[hit+3]!==localAdmission.status||u[hit+4]!==localAdmission.status)
                throw Error('Water reflection nearest interface inspection frame mismatch');
              localAdmission.nearest={state:u[hit+4],triangle:u[hit+5],visits:u[hit+6],tested:u[hit+7],
                distance:Array.from(f.subarray(hit+8,hit+10)),u:Array.from(f.subarray(hit+10,hit+12)),v:Array.from(f.subarray(hit+12,hit+14)),
                pointApproximation:Array.from(f.subarray(hit+16,hit+19)),normalApproximation:Array.from(f.subarray(hit+20,hit+23))};
              if(localAdmission.endpointCandidate)traversalRecords.push({state:u[hit+4],visits:u[hit+6],tested:u[hit+7],
                visitLimit:u[at+2],triangleLimit:u[at+3],...(workDiagnostics?{nodeBoxTests:f[hit+19],triangleIntersections:f[hit+23]}:{})});
            }
            const key=localAdmission.endpointCandidate?String(localAdmission.status):'no-opaque-endpoint';
            localAdmissionCounts[key]=(localAdmissionCounts[key]??0)+1;
            if(materialSnapshot){
              const at=materialOffset/4+i*8;
              if(u[at]!==u[6]||u[at+1]!==u[3]||u[at+2]!==i+1)throw Error('Water wave material inspection frame mismatch');
              const state=u[at+3];waveMaterialCounts[state]=(waveMaterialCounts[state]??0)+1;
              const childValues=[];
              for(let branch=0;branch<2;branch++){
                const j=i*2+branch,c=childrenOffset/4+j*32;
                if(u[c]!==u[6]||u[c+1]!==u[3]||u[c+2]!==j+1||u[c+3]!==i+1)throw Error('Water wave child inspection frame mismatch');
                const status=u[c+27];waveChildCounts[status]=(waveChildCounts[status]??0)+1;
                childValues.push({state:status,active:u[c+6]===1,side:u[c+5],terminalKind:u[c+7],coefficient:f[c+23],
                  radianceOrPendingRay:Array.from(f.subarray(c+28,c+32))});
              }
              localAdmission.waveMaterial={state,radiance:Array.from(f.subarray(at+4,at+8)),children:childValues};
            }
          }
          if(endpoints){
            const request={pixel:u[offset+20],origin:Array.from(f.subarray(offset,offset+3)),direction:Array.from(f.subarray(offset+4,offset+7)),
              maxDistance:f[offset+7],reflectionWeight:Array.from(f.subarray(offset+16,offset+20)),surfaceDistance:f[offset+23],
                localDirectionY:frameSnapshot[4]*f[offset+4]+frameSnapshot[5]*f[offset+5]+frameSnapshot[6]*f[offset+6],
                ...(localAdmission?{localAdmission}:{})};
            // Diagnostic selection only: show the strongest downward candidates.
            // This dot product is NOT a medium or visibility classification.
            sampledRequests.push(request);sampledRequests.sort((a,b)=>a.localDirectionY-b.localDirectionY);
            if(sampledRequests.length>8)sampledRequests.pop();
            if(localAdmission?.status===1&&admittedRequests.length<8)admittedRequests.push(request);
            if(localAdmission?.status===0){
              unresolvedRequests.push(request);unresolvedRequests.sort((a,b)=>(b.localAdmission.nearest?.visits??0)-(a.localAdmission.nearest?.visits??0));
              if(unresolvedRequests.length>8)unresolvedRequests.pop();
            }
            if(localAdmission?.waveMaterial?.state===1&&backgroundRequests.length<8&&
              localAdmission.waveMaterial.children.some(child=>child.state===1&&child.terminalKind===7))backgroundRequests.push(request);
          }
          if(u[offset+20]===flat&&records.length<8)records.push({pixel:u[offset+20],status,distance:f[offset+11],
            origin:Array.from(f.subarray(offset,offset+3)),direction:Array.from(f.subarray(offset+4,offset+7)),
            normal:Array.from(f.subarray(offset+8,offset+11)),reflectionWeight:Array.from(f.subarray(offset+16,offset+20)),
            serial:u[offset+21],slot:u[offset+22],surfaceDistance:f[offset+23]});
        }
        let staged;
        if(waveSnapshot?.wavefront){
          const at=wavefrontOffset/4;
          if(u[at+2]!==u[6]||u[at+3]!==u[3]||u[at+1]!==waveSnapshot.wavefront.candidateCapacity
            ||u[at+4]>count||u[at]>count*2048)throw Error('Wavefront queue inspection mismatch');
          staged={reservations:u[at],candidateCapacity:u[at+1],fallbackRequests:u[at+4],
            overflowReservations:Math.max(0,u[at]-u[at+1]),scope:'staged parent nearest only'};
          if(waveSnapshot.reference)staged.referenceComparison=compareWavefrontHits(
            u.subarray(waveOffset/4,waveOffset/4+waveSnapshot.size/4),u.subarray(referenceOffset/4,referenceOffset/4+waveSnapshot.reference.size/4),
            {count,owner:u[6],serial:u[3]});
        }
        return {count:u[0],overflow:u[1],capacity:u[2],serial:u[3],width:u[4],height:u[5],owner:u[6],pixel,...(staged?{wavefront:staged}:{}),
          ...(childWork?{childTraversalWork:summarizeChildTraversalWork(u.subarray(childWorkOffset/4,childWorkOffset/4+childWork.size/4),
            {count:count*2,owner:u[6],serial:u[3],actualChildren:u.subarray(childrenOffset/4,childrenOffset/4+materialSnapshot.children.size/4)})}:{}),
          ...(childReference?{childClearanceComparison:compareChildClearanceRecords(
            u.subarray(childrenOffset/4,childrenOffset/4+materialSnapshot.children.size/4),
            u.subarray(childReferenceOffset/4,childReferenceOffset/4+childReference.size/4),{count:count*2,owner:u[6],serial:u[3]})}:{}),
          ...(endpoints?{scope:'water-reflection-requests',radianceSource:'world-opaque-direct',sampledRequests,
            ...(admissionSnapshot?{localAdmissionCounts,admittedRequests,unresolvedRequests}:{}),
            ...(waveSnapshot?{traversalWork:summarizeTriangleTraversal(traversalRecords,{instrumented:workDiagnostics})}:{}),
            ...(materialSnapshot?{waveMaterialCounts,waveChildCounts,backgroundRequests}:{})}
            :{scope:'water-reflection-geometry',counts,selected:records})};
      }finally{
        if(mapped)staging.unmap();
        if(open)await device.popErrorScope();
        // A copy fence failure cannot authorize releasing its readback buffer.
        if(submitted&&!lost)await device.queue.onSubmittedWorkDone();
        if(staging){staging.destroy();pendingReadbacks.delete(staging);}
      }
    })();
    reads.add(job);job.then(()=>reads.delete(job),()=>reads.delete(job));return job;
  }
  function dispose(){
    closed=true;if(disposal)return disposal;
    disposal=(async()=>{
      await Promise.allSettled([active?.done,...reads]);
      if(active?.admissionToken){
        try{await admission.retire(active.admissionToken,device.queue.onSubmittedWorkDone());}
        catch(error){if(active.phase==='submitted')throw error;}
      }
      await stopChildren();
      if(!lost)await device.queue.onSubmittedWorkDone();
      for(const buffer of pendingReadbacks){buffer.destroy();pendingReadbacks.delete(buffer);}
      for(const texture of textures){texture.destroy();textures.delete(texture);}
      while(owned.length){owned[0].destroy();owned.shift();}active=null;
    })();
    const job=disposal;job.catch(()=>{if(disposal===job)disposal=null;});return job;
  }
  return Object.freeze({beginFrame,getRequestTargets,getCacheBinding,encodeResolve,abortFrame,retireFrame,inspect,dispose});
}

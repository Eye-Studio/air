import {createNearestWavefrontPlan} from '../engine/water/nearest-wavefront-contract.mjs';
import {createWavefrontAuthSource,createWavefrontCollectSource,wavefrontInitSource,createWavefrontFallbackSource} from '../shaders/webgpu/water-nearest-wavefront.mjs';
import {wavefrontCandidateSource,wavefrontResolveSource} from '../shaders/webgpu/water-nearest-wavefront-candidates.mjs';
import {createCascadeReflectionAdmissionQuerySource} from '../shaders/webgpu/water-cascade-reflection-admission.mjs';

/** Parent admission owns the geometry lease and permits only one in-flight frame. */
export async function createWaterNearestWavefront(device,{capacity,foldedSurface=false,candidateCapacity,compareReference=false,onCompileEvent}={}){
  if(typeof foldedSurface!=='boolean'||typeof compareReference!=='boolean')throw TypeError('wavefront modes');
  const plan=createNearestWavefrontPlan({queryCapacity:capacity,candidateCapacity,
    maxStorageBufferBindingSize:device.limits?.maxStorageBufferBindingSize,maxBufferSize:device.limits?.maxBufferSize,
    maxComputeWorkgroupsPerDimension:device.limits?.maxComputeWorkgroupsPerDimension});
  const owned=[];let closed=false,disposed=false,disposeJob=null;
  const buffer=(label,size,usage)=>{const b=device.createBuffer({label,size,usage});owned.push(b);return b;};
  async function compile(code,entryPoint,label=entryPoint){
    const startedAtMs=performance.now();
    const event=(state,error)=>{try{onCompileEvent?.({passId:label,stage:'pipeline',state,startedAtMs,
      timestampMs:performance.now(),elapsedMs:performance.now()-startedAtMs,...(error?{error:String(error.message??error)}:{})})?.catch?.(()=>{});}catch{}};
    event('running');device.pushErrorScope('validation');let job;
    try{job=device.createComputePipelineAsync({layout:'auto',compute:{module:device.createShaderModule({code,label}),entryPoint}});}
    catch(error){await device.popErrorScope();event('error',error);throw error;}
    const result=await Promise.allSettled([job,device.popErrorScope()]);
    const error=result.find(r=>r.status==='rejected')?.reason??result[1].value;
    if(error){event('error',error);throw error;}event('ready');return result[0].value;
  }
  const init=await compile(wavefrontInitSource,'wavefrontInitMain');
  const auth=await compile(createWavefrontAuthSource({foldedSurface}),'wavefrontAuthMain');
  const collect=await compile(createWavefrontCollectSource({foldedSurface}),'wavefrontCollectMain');
  const candidate=await compile(wavefrontCandidateSource,'wavefrontCandidateMain');
  const resolve=await compile(wavefrontResolveSource,'wavefrontResolveMain');
  const fallback=await compile(createWavefrontFallbackSource({foldedSurface}),'cascadeReflectionAdmissionMain','wavefrontFallback');
  const reference=compareReference?await compile(createCascadeReflectionAdmissionQuerySource({foldedSurface,nearestSurface:true}),
    'cascadeReflectionAdmissionMain','wavefrontReference'):null;
  let queries,queue,candidates,limits,referenceHits;
  device.pushErrorScope('validation');let scopeOpen=true;
  try{
    queries=buffer('wavefront query contexts',plan.queryBytes,128);
    queue=buffer('wavefront candidate FIFO',plan.queueBytes,128|4);
    candidates=buffer('wavefront precise candidates',plan.hitBytes,128);
    limits=buffer('wavefront capacity limits',16,64|8);
    referenceHits=reference?buffer('wavefront original oracle',capacity*96,128|4):null;
    const checked=device.popErrorScope();scopeOpen=false;const validation=await checked;if(validation)throw validation;
  }catch(error){if(scopeOpen)await device.popErrorScope();for(const b of owned)b.destroy();throw error;}
  const b=(binding,resource)=>({binding,resource:{buffer:resource,size:resource.size}});
  const group=(pipeline,index,entries)=>device.createBindGroup({layout:pipeline.getBindGroupLayout(index),entries});
  const run=(encoder,label,pipeline,groups,count)=>{
    const pass=encoder.beginComputePass({label});
    try{pass.setPipeline(pipeline);groups.forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(count);}finally{pass.end();}
  };
  return Object.freeze({
    plan,referenceHits,queue,
    encode(encoder,{vertices,base,index,nodes,info,meshFrame,expected,support,admissions,waveHits}){
      if(closed)throw Error('wavefront pass closed');
      device.queue.writeBuffer(limits,0,Uint32Array.from(plan.uniform));
      const mesh=p=>group(p,0,[b(0,vertices),b(1,base),b(2,meshFrame),b(4,index)]);
      const tree=p=>group(p,1,[b(0,nodes),b(1,vertices),b(2,index),b(3,info)]);
      const legacyResults=(p,hits)=>group(p,2,[b(0,admissions),b(1,support),b(2,expected),b(3,hits)]);
      if(reference)run(encoder,'wavefront reference oracle',reference,[mesh(reference),tree(reference),legacyResults(reference,referenceHits)],Math.ceil(capacity/32));
      run(encoder,'wavefront FIFO reset',init,[group(init,0,[b(0,queue),b(1,expected),b(2,limits)])],1);
      run(encoder,'wavefront launch authentication',auth,[mesh(auth),tree(auth),
        group(auth,2,[b(0,admissions),b(1,support),b(2,expected),b(3,queries),b(4,limits)])],Math.ceil(capacity/32));
      run(encoder,'wavefront box traversal',collect,[group(collect,0,[b(0,nodes),b(1,vertices),b(2,index),b(3,info),
        b(4,queries),b(5,queue),b(6,expected),b(7,limits)])],Math.ceil(capacity/32));
      run(encoder,'wavefront precise intersections',candidate,[group(candidate,0,[b(0,vertices),b(1,index),b(2,queries),
        b(3,queue),b(4,candidates),b(5,expected),b(6,limits)])],Math.ceil(plan.candidateCapacity/64));
      run(encoder,'wavefront nearest resolution',resolve,[group(resolve,0,[b(0,queries),b(1,queue),b(2,candidates),
        b(3,waveHits),b(4,admissions),b(5,expected),b(6,limits)])],Math.ceil(capacity/64));
      run(encoder,'wavefront exact fallback',fallback,[mesh(fallback),tree(fallback),legacyResults(fallback,waveHits)],Math.ceil(capacity/32));
    },
    dispose(){
      closed=true;if(disposed)return Promise.resolve();if(disposeJob)return disposeJob;
      disposeJob=(async()=>{await device.queue.onSubmittedWorkDone();for(const b of owned)b.destroy();disposed=true;})();
      disposeJob.catch(()=>{disposeJob=null;});return disposeJob;
    },
  });
}

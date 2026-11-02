import {createSpecularBudgetAdmission} from '../shaders/webgpu/specular-budget-admission.mjs';

/** Loopback QA source replacement: same transport, dispatches and resources.
 * Diagnostic comparison allocates readbacks; normal frames allocate no GPU resources. */
export async function createSpecularSourceCandidate({device,context,sources,functionRange,
  onStatus=()=>{},signal,transform}){
  if(!transform){const fresh=await import('../shaders/webgpu/point-sample-fusion.mjs'+new URL(import.meta.url).search);
    transform=fresh.fuseSinglePointTraceSample;}
  let mode='full',failed=null,closed=false,requested=false,disposal,comparisonResult=null;
  let counts={original:0,candidate:0,fallback:0,comparison:0};
  const variants={...context.pipelines},originals=new Map(),attestations=[],pending=[],flights=new Set();
  const hash=async code=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code))),n=>n.toString(16).padStart(2,'0')).join('');
  const alive=()=>{if(signal?.aborted||closed||failed)throw Error(failed||'Source candidate cancelled');};
  const fail=error=>{failed=String(error?.message??error);mode='full';requested=false;onStatus({disabled:true,mode,error:failed});};
  async function compile(code,entryPoint,layouts,label){
    alive();onStatus({compiling:label});device.pushErrorScope('validation');
    const module=device.createShaderModule({code,label}),scope=device.popErrorScope();
    const info=await module.getCompilationInfo(),error=await scope;
    if(error||info.messages.some(m=>m.type==='error'))throw Error(error?.message||info.messages.filter(m=>m.type==='error').map(m=>m.message).join('\n'));
    alive();const start=performance.now();device.pushErrorScope('validation');let job;
    try{job=device.createComputePipelineAsync({label,layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint}});}
    catch(error){await device.popErrorScope();throw error;}
    const pipelineScope=device.popErrorScope();let pipeline,validation;
    try{pipeline=await job;}finally{validation=await pipelineScope;}
    if(validation)throw Error(validation.message);
    alive();onStatus({ready:label,pipelineMs:performance.now()-start});return pipeline;
  }
  const cacheKey=Symbol.for('air.point-fusion.pipeline-cache.v1');
  let cache=device[cacheKey];if(!cache){cache=new WeakMap();try{Object.defineProperty(device,cacheKey,{value:cache});}catch{/* Optional device-local cache. */}}
  for(const {id} of context.options.stages){
    const pipeline=context.pipelines[id],record=sources.get(pipeline);originals.set(id,pipeline);
    if(!record)throw Error('Actual pipeline source missing: '+id);
    if(record.constants&&Object.keys(record.constants).length)throw Error('Unverified override constants');
    if(!record.code.includes('fn globalReliefTraceSample('))continue;
    let code;
    try{code=transform(record.code,functionRange);}catch(error){
      throw Error(String(error.message)+'\n'+JSON.stringify({stage:id,traceSample:functionRange(record.code,'globalReliefTraceSample').text}));}
    const key=await hash(code);
    attestations.push({id,originalSHA256:await hash(record.code),candidateSHA256:key});
    let versions=cache.get(pipeline);if(!versions){versions=new Map();cache.set(pipeline,versions);}
    if(versions.has(key)){variants[id]=versions.get(key);onStatus({ready:id,cached:true});}
    else{variants[id]=await compile(code,record.entryPoint,[0,1,2].map(n=>pipeline.getBindGroupLayout(n)),'point-fusion-'+id);
      versions.set(key,variants[id]);if(versions.size>4)versions.delete(versions.keys().next().value);}
  }
  if(!attestations.length)throw Error('No compatible single-point trace stage');
  const copyLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},
    {binding:1,visibility:4,storageTexture:{format:'rgba16float',access:'write-only'}}]});
  const copy=await compile(createSpecularBudgetAdmission().copy,'copyField',[copyLayout],'point-fusion-reference-copy');
  const gpuError=event=>fail(event.error);device.addEventListener?.('uncapturederror',gpuError);
  function encode(encoder,args,target){
    if(closed)throw Error('Source candidate disposed');
    const [,bank,scene,effects,width,height,slot,extra={}]=args;
    if(failed||slot!==0||width!==target.targetWidth||height!==target.targetHeight||extra.afterTile||extra.prepareIndirect
      ||[...originals].some(([id,p])=>bank[id]!==p)){
      counts.fallback++;if(counts.fallback===1||counts.fallback%120===0)onStatus({mode,fallback:true,sourceFrames:{...counts}});
      return context.owner.encode(...args);}
    const invoke=()=>context.owner.encode(encoder,variants,scene,effects,width,height,slot,extra);
    if(!requested){if(mode==='candidate'){invoke();counts.candidate++;}else{context.owner.encode(...args);counts.original++;}
      const frames=counts.original+counts.candidate;
      if(!comparisonResult&&(frames===1||frames%120===0))onStatus({mode,sourceFrames:{...counts},width,height,sources:attestations});return;}
    counts.comparison++;
    requested=false;const owned=[],row=Math.ceil(width*8/256)*256;
    const capture={width,height,row,owned,buffers:[]};pending.push(capture);
    const snapshot=label=>{
      const texture=device.createTexture({size:[width,height],format:'rgba16float',usage:15,label});owned.push(texture);
      const buffer=device.createBuffer({size:row*height,usage:1|8,label});owned.push(buffer);capture.buffers.push(buffer);
      device.queue.writeBuffer(buffer,0,new Uint32Array(row*height/4).fill(label==='reference'?0x7e227e22:0x7e117e11));
      const group=device.createBindGroup({layout:copyLayout,entries:[{binding:0,resource:target.fxTempView},{binding:1,resource:texture.createView()}]});
      const pass=encoder.beginComputePass({label:'point-fusion-diagnostic-copy'});
      try{pass.setPipeline(copy);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));}finally{pass.end();}
      encoder.copyTextureToBuffer({texture},{buffer,bytesPerRow:row},[width,height]);
    };
    context.owner.encode(...args);snapshot('reference');invoke();snapshot('candidate');
  }
  async function readCaptures(){
    const captures=pending.splice(0);if(!captures.length)return;
    try{await device.queue.onSubmittedWorkDone();
      for(const capture of captures){
        const {buffers,width,height,row}=capture;for(const b of buffers)await b.mapAsync(1);
        const words=buffers.map(b=>new Uint16Array(b.getMappedRange()));
        let differences=0,invalid=0,nonzero=0;
        for(let y=0;y<height;y++)for(let x=0;x<width*4;x++){
          const n=y*row/2+x,a=words[0][n],b=words[1][n];
          if((a&0x7c00)===0x7c00||(b&0x7c00)===0x7c00)invalid++;
          if(a!==b)differences++;if(x%4!==3&&(a&0x7fff)!==0)nonzero++;
        }
        const pass=!failed&&differences===0&&invalid===0&&nonzero>0;
        if(!pass)fail('Exact source-candidate HDR gate failed');
        comparisonResult={comparison:true,pass,width,height,differences,invalid,nonzero,sources:attestations,
          timingExcluded:true,scope:'Exact pre-atmosphere transport HDR only; not final/moving/native/frame-cost acceptance'};
        onStatus(comparisonResult);
      }
    }catch(error){fail(error);throw error;}
    finally{for(const c of captures){for(const b of c.buffers)b.unmap();for(const r of c.owned)r.destroy();}}
  }
  function afterSubmit(){const task=readCaptures();flights.add(task);
    task.then(()=>flights.delete(task),()=>flights.delete(task));return task;}
  return Object.freeze({encode(...args){try{return encode(...args);}catch(error){fail(error);throw error;}},afterSubmit,fail,
    setMode(value){if(!['full','candidate'].includes(value))throw Error('Unknown source mode');if(failed)return false;mode=value;
      counts={original:0,candidate:0,fallback:0,comparison:0};comparisonResult=null;return true;},
    requestCompare(){if(!failed){requested=true;comparisonResult=null;}},getStatus(){return {mode,ready:!closed&&!failed,
      comparison:comparisonResult,sourceFrames:{...counts},sources:attestations.slice()};},
    dispose(){if(disposal)return disposal;closed=true;device.removeEventListener?.('uncapturederror',gpuError);
      disposal=Promise.resolve().then(async()=>{try{await Promise.allSettled([...flights]);await device.queue.onSubmittedWorkDone();}finally{
        for(const c of pending.splice(0)){for(const b of c.buffers)b.unmap();for(const r of c.owned)r.destroy();}}});return disposal;}});
}

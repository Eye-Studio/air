function createCopyWGSL(){return `@group(0) @binding(0) var source:texture_2d<f32>;
@group(0) @binding(1) var destination:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn copyField(@builtin(global_invocation_id) gid:vec3u){
if(any(gid.xy>=textureDimensions(destination))){return;}
textureStore(destination,vec2i(gid.xy),textureLoad(source,vec2i(gid.xy),0));}`;}
const frameFields=[['hdr','fxTempView',16],['atmosphere','fxColorView',16],
  ['primary','gbufHit0View',32],['albedo','gbufHit1View',16],['material','gbufHit2View',16],
  ['auxiliary','gbufHit3View',16],['direct','litColorView',16],['scene','sceneOutView',16]];

export function createFrameComparisonPoisonWGSL(){
  return `@group(0) @binding(0) var<uniform> poison:vec4u;
${frameFields.map((f,n)=>`@group(0) @binding(${n+1}) var field${n}:texture_storage_2d<rgba${f[2]}float,write>;`).join('\n')}
@compute @workgroup_size(8,8) fn clearCurrent(@builtin(global_invocation_id) gid:vec3u){
if(any(gid.xy>=textureDimensions(field0))){return;}
let value=vec4f(bitcast<f32>(poison.x));let pixel=vec2i(gid.xy);
${frameFields.map((_,n)=>`textureStore(field${n},pixel,value);`).join('\n')}
}`;
}

/** Loopback QA source replacement: same transport, dispatches and resources.
 * Diagnostic comparison allocates readbacks; normal frames allocate no GPU resources. */
export async function createFrameSourceVariant({device,context,sources,functionRange,
  onStatus=()=>{},signal,transform,frameHook,analyzeField,selectDispatchMode,preparedPipelines,invokeFrame}){
  if(!frameHook||typeof transform!=='function')throw Error('Explicit frame hook and source transform required');
  if(frameHook?.handler)throw Error('Frame hook already owned');
  if(invokeFrame!==undefined&&typeof invokeFrame!=='function')throw TypeError('Frame invocation adapter must be a function');
  const suppliedIds=new Set();
  let mode='full',failed=null,closed=false,requested=false,disposal,comparisonResult=null;
  let counts={original:0,candidate:0,fallback:0,comparison:0};
  const variants={...context.pipelines},originals=new Map(),attestations=[],pending=[],flights=new Set();
  const hash=async code=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code))),n=>n.toString(16).padStart(2,'0')).join('');
  const alive=()=>{if(signal?.aborted||closed||failed)throw Error(failed||'Source candidate cancelled');};
  const fail=error=>{failed=String(error?.message??error);mode='full';requested=false;selectDispatchMode?.('full');onStatus({disabled:true,mode,error:failed});};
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
  const cacheKey=Symbol.for('air.frame-source-variant.pipeline-cache.v1');
  let cache=device[cacheKey];if(!cache){cache=new WeakMap();try{Object.defineProperty(device,cacheKey,{value:cache});}catch{/* Optional device-local cache. */}}
  let preparedPlan=null,changedStages=0;
  if(frameHook){
    if(!frameHook.lastWorldArgs){
      alive();onStatus({waiting:'next-world-frame'});
      await new Promise((resolve,reject)=>{
        const cleanup=()=>{if(frameHook.handler===observe)frameHook.handler=null;signal?.removeEventListener('abort',abort);};
        const abort=()=>{cleanup();reject(signal.reason??Error('World observation cancelled'));};
        const observe=args=>{try{const result=frameHook.invoke(args);
          if(!args[4]?.outputOnly){frameHook.lastWorldArgs=[null,args[1],null,null,{...args[4],afterPrimaryTrace:undefined}];cleanup();resolve();}return result;
        }catch(error){cleanup();reject(error);throw error;}};
        frameHook.handler=observe;signal?.addEventListener('abort',abort,{once:true});
        if(signal?.aborted)abort();
      });
    }
    alive();const args=frameHook.lastWorldArgs;
    frameHook.lastWorldArgs=[null,args[1],null,null,{...args[4],afterPrimaryTrace:undefined}];
    if(args[1]?.pipelines!==context.pipelines)throw Error('Active source bank changed before preparation; prepare again');
    preparedPlan=args[1].getDispatchPlan?.(args[4]??{})?.passes;
    if(!Array.isArray(preparedPlan)||!preparedPlan.includes('trace'))throw Error('Actual world plan unavailable');
  }
  const stages=frameHook?Object.keys(context.pipelines).filter(id=>preparedPlan.some(role=>role===id
    ||['direct','glass','specular','glossy','indirect'].includes(role)&&id.startsWith(role))).map(id=>({id})):context.options.stages;
  for(const {id} of stages){
    const pipeline=context.pipelines[id],record=sources.get(pipeline);originals.set(id,pipeline);
    if(!record)throw Error('Actual pipeline source missing: '+id);
    if(record.constants&&Object.keys(record.constants).length)throw Error('Unverified override constants');
    if(!record.code.includes('fn globalReliefTraceSample('))continue;
    let code;
    try{code=transform(record.code,functionRange,id);}catch(error){
      throw Error(String(error.message)+'\n'+JSON.stringify({stage:id,traceSample:functionRange(record.code,'globalReliefTraceSample').text}));}
    const key=await hash(code);
    if(code===record.code){attestations.push({id,originalSHA256:key,candidateSHA256:key,unchanged:true});continue;}
    changedStages++;
    attestations.push({id,originalSHA256:await hash(record.code),candidateSHA256:key});
    if(preparedPipelines?.[id]){
      const supplied=preparedPipelines[id],actual=sources.get(supplied);
      if(!actual||actual.code!==code||actual.entryPoint!==record.entryPoint
          ||actual.constants&&Object.keys(actual.constants).length)throw Error('Prepared candidate source mismatch: '+id);
      variants[id]=supplied;suppliedIds.add(id);continue;
    }
    let versions=cache.get(pipeline);if(!versions){versions=new Map();cache.set(pipeline,versions);}
    if(versions.has(key)){variants[id]=versions.get(key);onStatus({ready:id,cached:true});}
    else{const groups=frameHook?[...code.matchAll(/@group\s*\(\s*(\d+)u?\s*\)/g)].map(m=>Number(m[1])):[0,1,2];
      const count=Math.max(...groups)+1;
      if(!Number.isSafeInteger(count)||count<1||count>3)throw Error('Unsupported original bind group contract: '+id);
      variants[id]=await compile(code,record.entryPoint,Array.from({length:count},(_,n)=>pipeline.getBindGroupLayout(n)),'frame-source-variant-'+id);
      versions.set(key,variants[id]);if(versions.size>4)versions.delete(versions.keys().next().value);}
  }
  if(preparedPipelines&&Object.keys(preparedPipelines).some(id=>!suppliedIds.has(id)))throw Error('Unused prepared candidate stage');
  if(!changedStages&&typeof selectDispatchMode!=='function')throw Error('No actual source or dispatch changed');
  const copyLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},
    {binding:1,visibility:4,storageTexture:{format:'rgba16float',access:'write-only'}}]});
  const copy=await compile(createCopyWGSL(),'copyField',[copyLayout],'frame-source-variant-reference-copy');
  let copy32,copy32Layout,poisonPipeline,poisonLayout;
  if(frameHook){copy32Layout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},
    {binding:1,visibility:4,storageTexture:{format:'rgba32float',access:'write-only'}}]});
    copy32=await compile(createCopyWGSL().replace('rgba16float','rgba32float'),'copyField',[copy32Layout],'frame-source-variant-reference-copy32');
    poisonLayout=device.createBindGroupLayout({entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:16}},
      ...frameFields.map((f,n)=>({binding:n+1,visibility:4,storageTexture:{format:`rgba${f[2]}float`,access:'write-only'}}))]});
    poisonPipeline=await compile(createFrameComparisonPoisonWGSL(),'clearCurrent',[poisonLayout],'frame-source-variant-diagnostic-poison');}
  const gpuError=event=>fail(event.error);device.addEventListener?.('uncapturederror',gpuError);
  function encode(encoder,args,target){
    if(closed)throw Error('Source candidate disposed');
    if(frameHook)return context.owner.encode(...args);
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
      const pass=encoder.beginComputePass({label:'frame-source-variant-diagnostic-copy'});
      try{pass.setPipeline(copy);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));}finally{pass.end();}
      encoder.copyTextureToBuffer({texture},{buffer,bytesPerRow:row},[width,height]);
    };
    context.owner.encode(...args);snapshot('reference');invoke();snapshot('candidate');
  }
  async function readCaptures(){
    const captures=pending.splice(0);if(!captures.length)return;
    try{await device.queue.onSubmittedWorkDone();
      if(closed||signal?.aborted)return;
      for(const capture of captures){
        if(capture.fields){
          const fields=[];let differences=0,invalid=0,nonzero=0,qualityPass=true;
          for(const field of capture.fields){
            const maps=[];
            for(const buffer of field.buffers){await buffer.mapAsync(1);if(closed||signal?.aborted)return;maps.push(buffer.getMappedRange());}
            const values=maps.map(m=>field.bits===32?new Uint32Array(m):new Uint16Array(m));
            let diff=0,bad=0,nz=0;
            for(let y=0;y<capture.height;y++)for(let x=0;x<capture.width*4;x++){
              const n=y*field.row/(field.bits/8)+x,a=values[0][n],b=values[1][n];
              const mask=field.bits===32?0x7f800000:0x7c00;
              if((a&mask)===mask||(b&mask)===mask)bad++;
              if(a!==b)diff++;if(x%4!==3&&(a&(field.bits===32?0x7fffffff:0x7fff))!==0)nz++;
            }
            const quality=analyzeField?.({name:field.name,bits:field.bits,width:capture.width,height:capture.height,row:field.row,
              reference:values[0],candidate:values[1],kind:capture.kind});
            qualityPass=qualityPass&&(quality?.pass??(diff===0&&bad===0));
            fields.push({name:field.name,bits:field.bits,differences:diff,invalid:bad,nonzero:nz,quality});
            differences+=diff;invalid+=bad;if(field.name==='hdr')nonzero+=nz;
          }
          const pass=!failed&&qualityPass&&invalid===0&&nonzero>0;
          if(!pass)fail('Whole-frame source-candidate numeric gate failed');
          if(closed||signal?.aborted)return;
          comparisonResult={comparison:true,kind:capture.kind,pass,differences,invalid,nonzero,fields,
            ...(capture.kind==='omit'?{negativeControl:true,detected:!pass&&invalid>0}:{}),
            width:capture.width,height:capture.height,sources:attestations,timingExcluded:true,
            scope:'Same-view raw HDR, linear sceneOut and primary fields before late actor/post; explicit quality policy, not exact world roots or final display/native/FPS'};
          onStatus(comparisonResult);continue;
        }
        const {buffers,width,height,row}=capture;for(const b of buffers){await b.mapAsync(1);if(closed||signal?.aborted)return;}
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
  const proxies=new WeakMap();
  function candidatePipelines(owner){
    let proxy=proxies.get(owner);if(proxy)return proxy;
    const methods=new Map();
    proxy=new Proxy(owner,{get(target,key){if(key==='pipelines')return variants;
      const value=Reflect.get(target,key,target);if(typeof value!=='function')return value;
      if(methods.get(key)?.source!==value)methods.set(key,{source:value,bound:value.bind(target)});
      return methods.get(key).bound;}});proxies.set(owner,proxy);return proxy;
  }
  function dispatchFrame(args){
    if(closed)throw Error('Source candidate disposed');
    const [encoder,owner,scene,effects,options={}]=args;
    const target=frameHook.owner,views=target.getProBufferViews(),{targetWidth:width,targetHeight:height}=target.state;
    if(options.outputOnly)return frameHook.invoke(args);
    const plan=owner.getDispatchPlan?.(options)?.passes;
    const compatible=!failed&&owner.pipelines===context.pipelines&&[...originals].every(([id,p])=>owner.pipelines[id]===p)
      &&(options.viewWidth??width)===width&&(options.viewHeight??height)===height&&!(options.viewOffsetX??0)
      &&Array.isArray(plan)&&plan.join('|')===preparedPlan.join('|')
      &&!plan.some(p=>['glossy','indirect','glossyCopy','indirectCopy'].includes(p));
    if(!compatible){if(requested)fail('World comparison source, plan or domain changed before encoding');
      selectDispatchMode?.('full');
      counts.fallback++;if(!(failed&&comparisonResult)&&(counts.fallback===1||counts.fallback%120===0))onStatus({mode,fallback:true,sourceFrames:{...counts}});return frameHook.invoke(args);}
    const invoke=selected=>{
      selectDispatchMode?.(selected);
      const values=[encoder,selected==='candidate'?candidatePipelines(owner):owner,scene,effects,options];
      return invokeFrame?invokeFrame(values,selected,frameHook.invoke):frameHook.invoke(values);
    };
    if(!requested){const result=invoke(mode);counts[mode==='candidate'?'candidate':'original']++;
      const frames=counts.original+counts.candidate;
      if(!comparisonResult&&(frames===1||frames%120===0))onStatus({mode,wholeFrame:true,plan,sourceFrames:{...counts},width,height,sources:attestations});
      return result;
    }
    const kind=requested;requested=false;
    if(options.afterPrimaryTrace||options.deferOutput||!['trace','direct','specular','atmosphere','output'].every(p=>plan.includes(p))){
      fail('Comparison requires complete world producer ownership and no primary callbacks');return invoke('full');}
    counts.comparison++;
    const capture={width,height,kind,buffers:[],owned:[],fields:[]};pending.push(capture);
    for(const [name,key,bits] of frameFields){if(!views[key])throw Error('Missing comparison field: '+key);
      capture.fields.push({name,key,bits,row:Math.ceil(width*(bits/2)/256)*256,buffers:[]});}
    function poisonWorld(arm){
      const buffer=device.createBuffer({size:16,usage:64|8});capture.owned.push(buffer);
      device.queue.writeBuffer(buffer,0,new Uint32Array([arm?0x7fc01111:0x7fc02222,0,0,0]));
      const bg=device.createBindGroup({layout:poisonLayout,entries:[{binding:0,resource:{buffer}},
        ...frameFields.map((f,n)=>({binding:n+1,resource:views[f[1]]}))]});
      const pass=encoder.beginComputePass({label:'frame-source-variant-world-poison'});
      try{pass.setPipeline(poisonPipeline);pass.setBindGroup(0,bg);pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));}finally{pass.end();}
    }
    function snapshot(arm){for(const field of capture.fields){
      const {bits,row,key}=field,format=bits===32?'rgba32float':'rgba16float';
      const texture=device.createTexture({size:[width,height],format,usage:15,label:'frame-source-variant-'+field.name+'-'+arm});capture.owned.push(texture);
      const poison=bits===32?new Uint32Array(width*height*4).fill(arm?0x7fc01111:0x7fc02222)
        :new Uint16Array(width*height*4).fill(arm?0x7e11:0x7e22);
      device.queue.writeTexture({texture},poison,{bytesPerRow:width*(bits/2)},[width,height]);
      const buffer=device.createBuffer({size:row*height,usage:1|8});capture.owned.push(buffer);capture.buffers.push(buffer);field.buffers.push(buffer);
      device.queue.writeBuffer(buffer,0,new Uint32Array(row*height/4).fill(arm?0x7fc03333:0x7fc04444));
      const bg=device.createBindGroup({layout:bits===32?copy32Layout:copyLayout,entries:[{binding:0,resource:views[key]},{binding:1,resource:texture.createView()}]});
      const pass=encoder.beginComputePass({label:'frame-source-variant-world-diagnostic-copy'});
      try{pass.setPipeline(bits===32?copy32:copy);pass.setBindGroup(0,bg);pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));}finally{pass.end();}
      encoder.copyTextureToBuffer({texture},{buffer,bytesPerRow:row},[width,height]);
    }}
    poisonWorld(0);invoke('full');snapshot(0);poisonWorld(1);
    const result=kind==='omit'?undefined:invoke(kind==='control'?'full':'candidate');snapshot(1);
    if(kind==='omit')return invoke('full');
    return result;
  }
  const frameHandler=args=>{try{return dispatchFrame(args);}catch(error){fail(error);throw error;}};
  if(frameHook)frameHook.handler=frameHandler;
  let omitButton;
  if(frameHook&&typeof window!=='undefined'&&window.location?.hash==='#frame-source-variant-all'){
    omitButton=document.createElement('button');omitButton.textContent='Negative control: omit candidate world';
    omitButton.id='pointFusionOmit';omitButton.onclick=()=>{if(!failed&&!closed){requested='omit';comparisonResult=null;onStatus({requested:'omit'});}};
    document.querySelector('#prepareSignal')?.parentElement?.append(omitButton);
  }
  return Object.freeze({encode(...args){try{return encode(...args);}catch(error){fail(error);throw error;}},afterSubmit,fail,
    setMode(value){if(!['full','candidate'].includes(value))throw Error('Unknown source mode');if(failed||closed||signal?.aborted)return false;mode=value;
      counts={original:0,candidate:0,fallback:0,comparison:0};comparisonResult=null;return true;},
    requestCompare(kind='candidate'){if(!failed){requested=kind==='control'?'control':kind==='omit'&&frameHook?'omit':'candidate';comparisonResult=null;}},getStatus(){return {mode,ready:!closed&&!failed,
      comparison:comparisonResult,sourceFrames:{...counts},sources:attestations.slice()};},
    dispose(){if(disposal)return disposal;closed=true;selectDispatchMode?.('full');omitButton?.remove();device.removeEventListener?.('uncapturederror',gpuError);
      if(frameHook?.handler===frameHandler)frameHook.handler=null;
      disposal=Promise.resolve().then(async()=>{try{await Promise.allSettled([...flights]);await device.queue.onSubmittedWorkDone();}finally{
        for(const c of pending.splice(0)){for(const b of c.buffers)b.unmap();for(const r of c.owned)r.destroy();}}});return disposal;}});
}

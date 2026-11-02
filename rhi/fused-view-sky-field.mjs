/** Opt-in experiment. The caller owns immutable scene data through submission,
 * and must discard unsubmitted encoders before abortFrame/dispose. */
export async function prepareFusedViewSkyRuntime({device, sources, pipelines, aerial, contracts, signal, onStatus=()=>{}}) {
  const open=()=>{signal?.throwIfAborted();};
  open();
  const shaderSources={producer:sources?.producer,directPrepare:sources?.directPrepare,specularSolar:sources?.specularSolar};
  if(Object.values(shaderSources).some(code=>typeof code!=='string'||!code.length||code.length>2**22))
    throw Error('Fused sky shader sources required');
  const bindings={};
  const entries=kind=>{
    const base=contracts?.layouts?.[kind];
    if(!Array.isArray(base)||base.some(e=>e.binding===10))throw Error('Fused sky target contract collision');
    const result=[...base,{binding:10,visibility:4,storageTexture:{access:'read-only',format:'rgba32float',viewDimension:'2d'}}];
    bindings[kind]=base.map(e=>e.binding);
    if(result.filter(e=>e.storageTexture).length>(device.limits.maxStorageTexturesPerShaderStage??8))
      throw Error('Fused sky storage texture budget');
    return device.createBindGroupLayout({label:'fused-sky-'+kind,entries:result});
  };
  if(!aerial?.producer||!aerial.resolve||!aerial.producerLayout||!aerial.resolveLayout
      ||!pipelines?.directPrepare||!pipelines.specularSolarLighting)throw Error('Fused sky base runtime incomplete');
  const original={producer:aerial.producer,resolve:aerial.resolve,producerLayout:aerial.producerLayout,
    direct:pipelines.directPrepare,specular:pipelines.specularSolarLighting};
  const directLayout=entries('shade'),specularLayout=entries('specular');
  async function compile(code,entryPoint,layouts,label){
    open();onStatus({compiling:label});
    device.pushErrorScope('validation');let module,scope;
    try{module=device.createShaderModule({code,label});}finally{scope=device.popErrorScope();}
    const info=await module.getCompilationInfo(),error=await scope;
    if(error||info.messages.some(m=>m.type==='error'))throw Error(error?.message||info.messages.filter(m=>m.type==='error').map(m=>m.message).join('\n'));
    open();device.pushErrorScope('validation');let pending,validation;
    const start=performance.now();
    try{pending=device.createComputePipelineAsync({label,layout:device.createPipelineLayout({bindGroupLayouts:layouts}),compute:{module,entryPoint}});}
    finally{validation=device.popErrorScope();}
    let pipeline,problem;try{pipeline=await pending;}finally{problem=await validation;}
    if(problem)throw Error(problem.message);open();onStatus({ready:label,pipelineMs:performance.now()-start});return pipeline;
  }
  const producer=await compile(shaderSources.producer,'aerialFieldMain',
    [original.producer.getBindGroupLayout(0),original.producerLayout],'fused-view-sky-producer');
  const directPrepare=await compile(shaderSources.directPrepare,'directMain',
    [original.direct.getBindGroupLayout(0),directLayout,original.direct.getBindGroupLayout(2)],'fused-view-sky-direct');
  const specularSolarLighting=await compile(shaderSources.specularSolar,'specularMain',
    [original.specular.getBindGroupLayout(0),specularLayout,original.specular.getBindGroupLayout(2)],'fused-view-sky-specular');
  return Object.freeze({producer,directPrepare,specularSolarLighting,directLayout,specularLayout,
    originalProducer:original.producer,originalResolve:original.resolve,producerLayout:original.producerLayout,
    directEntries:Object.freeze(bindings.shade),specularEntries:Object.freeze(bindings.specular)});
}

export function createFusedViewSkyField({device,runtime,maxViews=4}) {
  if(!runtime?.producer||!runtime.directLayout||!runtime.specularLayout||!runtime.producerLayout
      ||!Number.isSafeInteger(maxViews)||maxViews<1||maxViews>16)throw Error('Fused sky runtime/view budget required');
  const views=new Map(),retired=[],flights=new Set();
  let active=null,closed=false,disposal=null;
  const destroy=e=>e.texture.destroy();
  const resourceKeys={0:'gbufHit0View',1:'gbufHit1View',2:'gbufHit2View',3:'gbufHit3View',
    4:'litColorView',8:'fxScratchView',9:'fxTempView'};
  function prepare({encoder,sceneBindGroup,views:targets,slot,targetWidth,targetHeight,viewWidth,viewHeight,viewOffsetX=0,aerial}) {
    if(closed)throw Error('Fused sky owner closed');
    if(!encoder||!sceneBindGroup||!Number.isSafeInteger(slot)||slot<0||slot>=maxViews
        ||[targetWidth,targetHeight,viewWidth,viewHeight].some(v=>!Number.isSafeInteger(v)||v<1)
        ||!Number.isSafeInteger(viewOffsetX)||viewOffsetX<0||viewOffsetX+viewWidth>targetWidth||viewHeight>targetHeight
        ||aerial?.producer!==runtime.originalProducer||aerial.resolve!==runtime.originalResolve
        ||aerial.producerLayout!==runtime.producerLayout)throw Error('Fused sky frame/view/source mismatch');
    if(active&&active.encoder!==encoder)throw Error('Submit/discard previous fused sky frame first');
    if(active?.slots.has(slot))throw Error('Fused sky view already reserved in this encoder');
    const width=Math.ceil(viewWidth/2),height=Math.ceil(viewHeight/2);
    if(Math.max(width,height)>(device.limits.maxTextureDimension2D??8192))throw Error('Fused sky texture limit');
    const keys=[...new Set([...runtime.directEntries,...runtime.specularEntries,0,2])];
    if(keys.some(i=>!resourceKeys[i]||!targets?.[resourceKeys[i]]))throw Error('Fused sky target views incomplete');
    let entry=views.get(slot);
    if(!entry||entry.width!==width||entry.height!==height){
      const texture=device.createTexture({label:'fused-view-sky',size:[width,height],format:'rgba32float',usage:8|1|2});
      let field;try{field=texture.createView();}catch(error){texture.destroy();throw error;}
      const next={texture,field,width,height,identity:null,groups:null};
      if(entry)retired.push(entry);views.set(slot,next);entry=next;
    }
    const identity=keys.map(i=>targets[resourceKeys[i]]);
    if(!entry.identity||identity.some((v,i)=>v!==entry.identity[i])){
      const group=(layout,bindings)=>device.createBindGroup({layout,entries:[
        ...bindings.map(binding=>({binding,resource:targets[resourceKeys[binding]]})),{binding:10,resource:entry.field}]});
      const groups={producer:group(runtime.producerLayout,[0,2]),direct:group(runtime.directLayout,runtime.directEntries),
        specular:group(runtime.specularLayout,runtime.specularEntries)};
      entry.identity=identity;entry.groups=groups;
    }
    active??={encoder,slots:new Set(),records:[]};active.slots.add(slot);
    const record={produced:false};active.records.push(record);
    const frame=active;
    const metadata=Object.freeze({encoder,sceneBindGroup,hit0:targets.gbufHit0View,hit2:targets.gbufHit2View,
      sourceProducer:aerial.producer,sourceResolve:aerial.resolve,targetWidth,targetHeight,viewWidth,viewHeight,viewOffsetX,
      format:'rgba32float',view:entry.field});
    return Object.freeze({
      // Borrowed for explicit QA copies only; destruction remains with this owner.
      fieldForInspection:Object.freeze({texture:entry.texture,view:entry.field,width,height}),
      directStageEffects:Object.freeze({directPrepare:entry.groups.direct}),
      specularStageEffects:Object.freeze({specularSolarLighting:entry.groups.specular}),
      encodeProducer(){
        if(closed||active!==frame||record.produced)throw Error('Stale/duplicate fused sky producer');
        record.produced=true;
        const pass=encoder.beginComputePass({label:'fused-view-sky-produce'});
        try{pass.setPipeline(runtime.producer);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,entry.groups.producer);
          pass.dispatchWorkgroups(Math.ceil(viewWidth/16),Math.ceil(viewHeight/16));}finally{pass.end();}
        return metadata;
      },
    });
  }
  return Object.freeze({prepare,
    afterSubmit(encoder){
      if(!active)return Promise.resolve();
      if(active.encoder!==encoder||active.records.some(r=>!r.produced))throw Error('Incomplete fused sky submission');
      active=null;
      if(!retired.length)return Promise.resolve();
      const batch=retired.splice(0),flight=device.queue.onSubmittedWorkDone().finally(()=>{for(const e of batch)destroy(e);});
      flights.add(flight);flight.then(()=>flights.delete(flight),()=>flights.delete(flight));return flight;
    },
    abortFrame(encoder){if(active&&active.encoder!==encoder)throw Error('Wrong fused sky encoder abort');active=null;},
    dispose(){
      if(disposal)return disposal;
      if(active)return Promise.reject(Error('Discard unsubmitted fused sky encoder before disposal'));
      closed=true;
      disposal=Promise.resolve().then(async()=>{try{await Promise.allSettled([...flights]);await device.queue.onSubmittedWorkDone();}
        finally{for(const e of views.values())destroy(e);views.clear();for(const e of retired.splice(0))destroy(e);}});
      return disposal;
    },
  });
}

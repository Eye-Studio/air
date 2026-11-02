export async function prepareDemandSkyRuntime({device,sources,pipelines,contracts,signal,onStatus=()=>{}}){
  const open=()=>signal?.throwIfAborted();open();
  const code=Object.fromEntries(['producer','primaryMark','specularMark','directPrepare','specularSolar','clear'].map(k=>[k,sources?.[k]]));
  if(Object.values(code).some(s=>typeof s!=='string'||!s.length||s.length>2**22))throw Error('Demand sky sources required');
  const originals={direct:pipelines?.directPrepare,specular:pipelines?.specularSolarLighting};
  if(!originals.direct||!originals.specular)throw Error('Demand sky original pipelines required');
  const storage=(binding,type='storage')=>({binding,visibility:4,buffer:{type}});
  const texture=(binding,access,format='rgba32float')=>({binding,visibility:4,storageTexture:{access,format,viewDimension:'2d'}});
  const layout=(label,entries)=>device.createBindGroupLayout({label,entries});
  if((contracts?.sceneLayout?.filter(e=>e.buffer?.type?.includes('storage')).length??Infinity)+1
      >(device.limits.maxStorageBuffersPerShaderStage??8))throw Error('Demand sky scene storage budget');
  const originalEntries={};
  const extended=kind=>{
    const base=contracts?.layouts?.[kind];
    if(!Array.isArray(base)||base.some(e=>e.binding===10))throw Error('Demand sky binding collision');
    const entries=[...base,texture(10,'read-only')];originalEntries[kind]=Object.freeze(base.map(e=>e.binding));
    if(entries.filter(e=>e.storageTexture).length>(device.limits.maxStorageTexturesPerShaderStage??8))
      throw Error('Demand sky texture budget');
    return layout('demand-sky-'+kind,entries);
  };
  const layouts={direct:extended('shade'),specular:extended('specular'),
    produce:layout('demand-sky-produce',[storage(0),texture(1,'write-only')]),
    primary:layout('demand-sky-primary',[texture(0,'read-only'),storage(1)]),
    scan:layout('demand-sky-scan',[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:16}},
      storage(1,'read-only-storage'),storage(2)]),
    clear:layout('demand-sky-clear',[storage(0),texture(1,'write-only')])};
  const timings={};
  async function compile(id,entryPoint,groups){
    open();onStatus({compiling:id,preparationTimings:{...timings}});
    device.pushErrorScope('validation');let module,validation;
    try{module=device.createShaderModule({code:code[id],label:'demand-sky-'+id});}finally{validation=device.popErrorScope();}
    const info=await module.getCompilationInfo(),problem=await validation;
    if(problem||info.messages.some(m=>m.type==='error'))throw Error(problem?.message||info.messages.filter(m=>m.type==='error').map(m=>m.message).join('\n'));
    open();const start=performance.now();device.pushErrorScope('validation');let pending;
    try{pending=device.createComputePipelineAsync({label:'demand-sky-'+id,
      layout:device.createPipelineLayout({bindGroupLayouts:groups}),compute:{module,entryPoint}});}
    finally{validation=device.popErrorScope();}
    let value,error;try{value=await pending;}finally{error=await validation;}
    if(error)throw Error(error.message);open();timings[id]=performance.now()-start;
    onStatus({ready:id,preparationTimings:{...timings}});return value;
  }
  const scene=originals.direct.getBindGroupLayout(0),result={};
  result.clear=await compile('clear','demandSkyClearMain',[layouts.clear]);
  result.specularMark=await compile('specularMark','demandSkySpecularMain',[layouts.scan]);
  result.primaryMark=await compile('primaryMark','demandSkyPrimaryMain',[scene,layouts.primary]);
  result.producer=await compile('producer','demandSkyProduceMain',[scene,layouts.produce]);
  result.directPrepare=await compile('directPrepare','directMain',[scene,layouts.direct,originals.direct.getBindGroupLayout(2)]);
  result.specularSolarLighting=await compile('specularSolar','specularMain',[
    originals.specular.getBindGroupLayout(0),layouts.specular,originals.specular.getBindGroupLayout(2)]);
  return Object.freeze({...result,layouts:Object.freeze(layouts),originals:Object.freeze(originals),
    directEntries:originalEntries.shade,specularEntries:originalEntries.specular,timings:Object.freeze(timings)});
}

/** Optional same-frame angular work sharing. No temporal reuse or CPU readback. */
export function createDemandSkyField({device,runtime,maxViews=4}){
  if(!runtime?.producer||!runtime.clear||!runtime.primaryMark||!runtime.specularMark
      ||!Number.isSafeInteger(maxViews)||maxViews<1||maxViews>16)throw Error('Demand sky runtime/view budget');
  if((device.limits.maxTextureDimension2D??8192)<512)throw Error('Demand sky texture limit');
  const entries=new Map(),retired=[],flights=new Set();let active=null,closed=false,disposal;
  const keys={0:'gbufHit0View',1:'gbufHit1View',2:'gbufHit2View',3:'gbufHit3View',
    4:'litColorView',8:'fxScratchView',9:'fxTempView'};
  function prepare({encoder,sceneBindGroup,views,slot,targetWidth,targetHeight,viewWidth,viewHeight,viewOffsetX=0}){
    if(closed||!encoder||!sceneBindGroup||!Number.isSafeInteger(slot)||slot<0||slot>=maxViews
        ||[targetWidth,targetHeight,viewWidth,viewHeight].some(v=>!Number.isSafeInteger(v)||v<1)
        ||!Number.isSafeInteger(viewOffsetX)||viewOffsetX<0||viewOffsetX+viewWidth>targetWidth||viewHeight>targetHeight)
      throw Error('Demand sky frame/view identity');
    if(active&&active.encoder!==encoder||active?.slots.has(slot))throw Error('Demand sky frame already active');
    const bindings=[...new Set([...runtime.directEntries,...runtime.specularEntries,0])];
    if(bindings.some(i=>!keys[i]||!views?.[keys[i]]))throw Error('Demand sky targets incomplete');
    let entry=entries.get(slot);
    if(!entry){
      const texture=device.createTexture({label:'demand-sky-field',size:[512,512],format:'rgba32float',usage:11});
      let flags,field;
      try{flags=device.createBuffer({label:'demand-sky-flags',size:512*512*4,usage:140});field=texture.createView();}
      catch(error){texture.destroy();flags?.destroy();throw error;}
      entry={texture,flags,field,identity:null,groups:null,parameterPlan:null,parameters:new Map()};entries.set(slot,entry);
    }
    const identity=bindings.map(i=>views[keys[i]]);
    if(!entry.identity||identity.some((v,i)=>v!==entry.identity[i])){
      const bg=(layout,values)=>device.createBindGroup({layout,entries:values});
      const override=(layout,list)=>bg(layout,[...list.map(binding=>({binding,resource:views[keys[binding]]})),
        {binding:10,resource:entry.field}]);
      const groups={direct:override(runtime.layouts.direct,runtime.directEntries),
        specular:override(runtime.layouts.specular,runtime.specularEntries),
        primary:bg(runtime.layouts.primary,[{binding:0,resource:views.gbufHit0View},{binding:1,resource:{buffer:entry.flags}}]),
        producer:bg(runtime.layouts.produce,[{binding:0,resource:{buffer:entry.flags}},{binding:1,resource:entry.field}]),
        clear:bg(runtime.layouts.clear,[{binding:0,resource:{buffer:entry.flags}},{binding:1,resource:entry.field}])};
      entry.identity=identity;entry.groups=groups;
    }
    active??={encoder,slots:new Set(),records:[]};const frame=active;frame.slots.add(slot);
    const record={primary:false,sealed:false,next:0,pixels:0,plan:null};frame.records.push(record);
    const live=()=>{if(closed||active!==frame)throw Error('Stale demand sky frame');};
    const produce=pass=>{pass.setPipeline(runtime.producer);pass.setBindGroup(0,sceneBindGroup);
      pass.setBindGroup(1,entry.groups.producer);pass.dispatchWorkgroups(64,64);};
    return Object.freeze({
      fieldForInspection:Object.freeze({texture:entry.texture,flags:entry.flags,width:512,height:512}),
      directStageEffects:Object.freeze({directPrepare:entry.groups.direct}),
      specularStageEffects:Object.freeze({specularSolarLighting:entry.groups.specular}),
      encodePrimary(){live();if(record.primary)throw Error('Duplicate demand sky primary');record.primary=true;
        const pass=encoder.beginComputePass({label:'demand-sky-primary'});
        try{pass.setPipeline(runtime.clear);pass.setBindGroup(0,entry.groups.clear);pass.dispatchWorkgroups(64,64);
          pass.setPipeline(runtime.primaryMark);pass.setBindGroup(0,sceneBindGroup);pass.setBindGroup(1,entry.groups.primary);
          pass.dispatchWorkgroups(Math.ceil(viewWidth/8),Math.ceil(viewHeight/8));produce(pass);
        }finally{pass.end();}},
      stageObserver:Object.freeze({stageId:'specularExpand',encode({pass,scratch,plan,tile,tileIndex,slot:actualSlot}){
        live();if(!record.primary||record.sealed||actualSlot!==slot||plan?.width!==viewWidth||plan?.height!==viewHeight
            ||!Array.isArray(plan.tiles)||!plan.tiles.length||plan.tiles.length>4096||tileIndex!==record.next
            ||plan.tiles[tileIndex]!==tile||record.plan&&record.plan!==plan)throw Error('Demand sky tile order/view mismatch');
        const count=tile.width*tile.height;
        if(!Number.isSafeInteger(count)||count<1||record.pixels+count>viewWidth*viewHeight
            ||Math.ceil(count/64)>(device.limits.maxComputeWorkgroupsPerDimension??65535))throw Error('Demand sky tile budget');
        if(entry.parameterPlan!==plan){for(const item of entry.parameters.values())retired.push(item.buffer);
          entry.parameters=new Map();entry.parameterPlan=plan;}
        let parameter=entry.parameters.get(count);
        if(!parameter){const buffer=device.createBuffer({label:'demand-sky-count',size:16,usage:64,mappedAtCreation:true});
          new Uint32Array(buffer.getMappedRange()).set([count,0,0,0]);buffer.unmap();
          parameter={buffer,scratch:null,group:null};entry.parameters.set(count,parameter);}
        if(parameter.scratch!==scratch){parameter.group=device.createBindGroup({layout:runtime.layouts.scan,entries:[
          {binding:0,resource:{buffer:parameter.buffer}},{binding:1,resource:{buffer:scratch}},
          {binding:2,resource:{buffer:entry.flags}}]});parameter.scratch=scratch;}
        pass.setPipeline(runtime.specularMark);pass.setBindGroup(0,parameter.group);pass.dispatchWorkgroups(Math.ceil(count/64));
        produce(pass);record.plan=plan;record.next++;record.pixels+=count;
      }}),
      seal(){live();if(record.sealed||!record.primary||!record.plan||record.next!==record.plan.tiles.length
          ||record.pixels!==viewWidth*viewHeight)throw Error('Incomplete demand sky frame');record.sealed=true;},
    });
  }
  return Object.freeze({prepare,
    afterSubmit(encoder){if(!active)return Promise.resolve();
      if(active.encoder!==encoder||active.records.some(r=>!r.sealed))throw Error('Incomplete demand sky submission');
      active=null;if(!retired.length)return Promise.resolve();const batch=retired.splice(0);
      const task=device.queue.onSubmittedWorkDone().finally(()=>{for(const buffer of batch)buffer.destroy();});
      flights.add(task);task.then(()=>flights.delete(task),()=>flights.delete(task));return task;},
    abortFrame(encoder){if(active&&active.encoder!==encoder)throw Error('Wrong demand sky abort encoder');active=null;},
    dispose(){if(disposal)return disposal;if(active)return Promise.reject(Error('Discard unsubmitted demand sky encoder first'));
      closed=true;disposal=Promise.resolve().then(async()=>{try{await Promise.allSettled([...flights]);await device.queue.onSubmittedWorkDone();}
        finally{for(const entry of entries.values()){entry.texture.destroy();entry.flags.destroy();
          for(const item of entry.parameters.values())item.buffer.destroy();}entries.clear();
          for(const buffer of retired.splice(0))buffer.destroy();}});return disposal;},
  });
}

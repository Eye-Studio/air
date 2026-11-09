import {buildIndirectSkyContinuation} from '../shaders/webgpu/indirect-sky-continuation.mjs';
import {specializeIndirectPixelStride} from '../shaders/webgpu/indirect-pixel-stride.mjs';
import {specializeIndirectCoverageFallback} from '../shaders/webgpu/indirect-coverage-fallback.mjs';
import {planIndirectContinuation,packIndirectContinuationUniforms,withIndirectTileUniforms}
  from '../engine/render/indirect-continuation-plan.mjs';

/** Bounded exact indirect executor. No scene admission, implicit compilation or
 * geometry/radiance caching. Caller retains borrowed scene/targets until fence. */
export function createWebGPUIndirectContinuation({device,canonical,selector,sceneLayoutDescriptor,
  indirectLayoutDescriptor,compile,bodyRadius,maxFrames=3,maxTiles=4096,pixelStride=1,coverageFallback=false}={}) {
  if(!device?.queue || typeof device.lost?.then!=='function' || typeof compile!=='function'
    || !Array.isArray(sceneLayoutDescriptor?.entries) || !Array.isArray(indirectLayoutDescriptor?.entries)
    || !Number.isInteger(maxFrames)||maxFrames<1||maxFrames>8||!Number.isInteger(maxTiles)||maxTiles<1||maxTiles>4096
    || ![1,2].includes(pixelStride)||typeof coverageFallback!=='boolean'||(coverageFallback&&pixelStride!==1))
    throw TypeError('Bounded indirect device, compiler and layout contracts required');
  const graph=buildIndirectSkyContinuation({canonical,selector,bodyRadius,sceneLayout:sceneLayoutDescriptor,
    indirectLayout:indirectLayoutDescriptor,fieldLayout:{entries:[
      {binding:0,visibility:4,texture:{sampleType:'unfilterable-float'}},
      {binding:1,visibility:4,buffer:{type:'uniform',minBindingSize:80}}]}});
  const alignment=device.limits?.minUniformBufferOffsetAlignment??256;
  const maxBufferSize=device.limits?.maxBufferSize??256*1024*1024;
  const snapshots=graph.stages.map(source=>{const sparse=specializeIndirectPixelStride(source,pixelStride);
    const stage=coverageFallback?specializeIndirectCoverageFallback(sparse):sparse;
    return {stage,...withIndirectTileUniforms(stage)};});
  const slots=new Set(),pending=new Map(),live=new Set(),waiters=new Set(),errors=[];
  const poisoned=new WeakSet(),submitted=new WeakSet();
  let runtime=null,preparing=null,failure=null,closed=false,lost=false,nextTag=0,retirement=null;
  let field=null,domain=null,poison=null;
  device.lost.then(()=>{lost=true;});
  const notify=()=>{for(const wake of waiters)wake();waiters.clear();};
  const assertOpen=()=>{if(closed||lost)throw Error('Indirect continuation closed or device lost');};
  const storage=()=>GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC;
  const destroy=items=>{for(const item of items.toReversed())item.destroy();};
  const fixedOwned=[];
  const make=(owned,size,usage,label)=>{
    if(!Number.isSafeInteger(size)||size<=0||size>maxBufferSize)throw RangeError('Indirect buffer limit');
    const buffer=device.createBuffer({size,usage,label});owned.push(buffer);return buffer;
  };
  const prepare=()=>{
    if(closed||lost)return Promise.reject(Error('Indirect continuation closed or lost'));
    if(preparing)return preparing;
    preparing=(async()=>{
      const layouts=new Map(),pipelines=new Map(),ready=[];
      for(const snapshot of snapshots) {
        assertOpen();const {stage,bindGroups,dynamicRoles}=snapshot;
        const layoutKey=JSON.stringify(bindGroups);
        let groups=layouts.get(layoutKey);
        if(!groups){groups=bindGroups.map(g=>device.createBindGroupLayout(g));layouts.set(layoutKey,groups);}
        const key=stage.code+'\n'+stage.entryPoint+'\n'+layoutKey;
        let pipeline=pipelines.get(key);
        if(!pipeline) {
          pipeline=await compile({code:stage.code,entryPoint:stage.entryPoint,label:'indirect-continuation-'+stage.id,
            bindGroups,layout:device.createPipelineLayout({bindGroupLayouts:groups}),assertOpen});
          assertOpen();if(!pipeline)throw Error('Indirect compiler returned no pipeline');pipelines.set(key,pipeline);
        }
        ready.push({stage,pipeline,bindGroups,dynamicRoles,
          layouts:groups.map((layout,i)=>pipeline.getBindGroupLayout?.(i)??layout)});
      }
      assertOpen();
      domain=make(fixedOwned,80,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,'indirect-exact-domain');
      device.queue.writeBuffer(domain,0,new Float32Array(20));
      poison=make(fixedOwned,graph.manifest.queries.maxSun*4,GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST,'indirect-root-poison');
      device.queue.writeBuffer(poison,0,new Uint32Array(graph.manifest.queries.maxSun).fill(0x7fc0a111));
      field=device.createTexture({label:'indirect-unused-field',size:[1,1],format:'rgba32float',usage:GPUTextureUsage.TEXTURE_BINDING});
      fixedOwned.push(field);runtime=ready;
    })().catch(error=>{failure=error;throw error;});
    preparing.catch(()=>{});return preparing;
  };
  const uniformPlanes=['tile','viewAdmission','sunAdmission','hitAdmission'];
  const resizeUniforms=(slot,bytes)=>{
    if(slot.uniformBytes>=bytes)return;
    const owned=[],replacement={};
    try {for(const name of uniformPlanes)replacement[name]=make(owned,bytes,
      GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,'indirect-'+name);}
    catch(error){destroy(owned);throw error;}
    destroy(slot.uniformOwned);slot.uniformOwned=owned;Object.assign(slot.resources,replacement);slot.uniformBytes=bytes;
  };
  const createSlot=bytes=>{
    const slot={owned:[],uniformOwned:[],uniformBytes:0,resources:{},busy:false};
    try {
      slot.resources['scene:0']=make(slot.owned,512,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,'indirect-frame-snapshot');
      slot.resources.state=make(slot.owned,graph.manifest.state.bytes,storage(),'indirect-state');
      for(const [prefix,count] of [['view',graph.manifest.queries.maxView],['sun',graph.manifest.queries.maxSun],['hit',graph.manifest.queries.maxHit]]) {
        for(const [suffix,stride] of [['Queries',32],['Results',4],['Ready',4]])
          slot.resources[prefix+suffix]=make(slot.owned,count*stride,storage(),'indirect-'+prefix+suffix);
      }
      resizeUniforms(slot,bytes);slots.add(slot);return slot;
    } catch(error){destroy(slot.uniformOwned);destroy(slot.owned);throw error;}
  };
  function validate(input) {
    const {encoder,uniforms,renderOrigin,sceneEntries,views,geometry,width,height,targetWidth,targetHeight}=input;
    if(!encoder || typeof encoder.beginComputePass!=='function' || poisoned.has(encoder)||submitted.has(encoder))
      throw Error('Fresh unpoisoned indirect encoder required');
    if(!(uniforms instanceof Float32Array)||![124,128].includes(uniforms.length)||!uniforms.every(Number.isFinite)
      ||uniforms[0]!==width||uniforms[1]!==height||!Number.isInteger(uniforms[2])||uniforms[2]<0)
      throw TypeError('Exact uploaded 496B/512B view snapshot required');
    if(!Array.isArray(renderOrigin)||renderOrigin.length!==3||!renderOrigin.every(Number.isFinite))throw TypeError('F64 render origin required');
    const maxTextureSize=device.limits?.maxTextureDimension2D??16384;
    if(!Number.isSafeInteger(targetWidth)||!Number.isSafeInteger(targetHeight)||targetWidth>maxTextureSize||targetHeight>maxTextureSize
      ||uniforms[2]+width>targetWidth||height>targetHeight)
      throw RangeError('Indirect view exceeds target');
    const plan=planIndirectContinuation({width:Math.ceil(width/pixelStride),height:Math.ceil(height/pixelStride),alignment,maxTiles,maxBufferSize});
    const scene=new Map();
    if(!Array.isArray(sceneEntries))throw TypeError('Actual scene binding entries required');
    for(const entry of sceneEntries) {
      if(!Number.isInteger(entry.binding)||scene.has(entry.binding)||!entry.resource)throw TypeError('Unique actual scene bindings required');
      scene.set(entry.binding,entry.resource);
    }
    for(const b of [16,18]) {
      const g=geometry?.[b===16?'terrain':'relief'];
      if(!g?.buffer||!g.epoch||scene.get(b)?.buffer!==g.buffer)throw TypeError('Exact scene geometry snapshot required');
    }
    const targets={0:views?.gbufHit0View,1:views?.gbufHit1View,2:views?.gbufHit2View,3:views?.gbufHit3View,
      8:views?.fxScratchView,9:views?.fxTempView};
    if(Object.values(targets).some(v=>!v)||targets[8]===targets[9])throw TypeError('Distinct actual indirect input/output views required');
    let coverage=null;
    if(coverageFallback){
      const mask=input.coverage;
      if(mask?.width!==width||mask?.height!==height||!mask.buffer||!Number.isSafeInteger(mask.buffer.size)
        ||mask.buffer.size<width*height*4)throw TypeError('Full view-local coverage buffer required');
      coverage=mask.buffer;
    }
    for(const {stage} of runtime)for(const group of [0,1])for(const e of stage.bindGroups[group].entries)
      if(group===0?e.binding!==0&&!scene.has(e.binding):!targets[e.binding])throw Error('Missing borrowed indirect resource');
    if(nextTag+plan.tileCount>0xffffffff)throw RangeError('Indirect generation exhausted; drain and recreate owner');
    const frame=new Float32Array(128);frame.set(uniforms);
    let sky=null;
    if(input.sky!==undefined&&input.sky!==null){
      const value=input.sky;
      if(!value.view||value.texture?.width!==64||value.texture?.height!==32||value.texture?.format!=='rgba32float'
        ||!(value.domain instanceof Float32Array)||value.domain.length!==20||!value.domain.every(Number.isFinite)
        ||![0,1].includes(value.domain[16]))throw TypeError('Borrowed 64x32 sky field and finite domain snapshot required');
      sky={view:value.view,texture:value.texture,domain:value.domain.slice()};
    }
    return {encoder,plan,scene,targets,frame,origin:Object.freeze([...renderOrigin]),geometry,sky,coverage};
  }
  return Object.freeze({
    prepare,
    validateInput(input){assertOpen();if(!runtime)throw Error('Prepare indirect owner before input validation');validate(input);return true;},
    encode(input) {
      assertOpen();if(!runtime||failure||errors.length)return false;
      const snapshot=validate(input);
      let slot=[...slots].find(s=>!s.busy);
      if(!slot&&slots.size>=maxFrames)return false;
      const packet=packIndirectContinuationUniforms(snapshot.plan,nextTag+1);
      nextTag+=snapshot.plan.tileCount;
      slot??=createSlot(snapshot.plan.uniformBytes);resizeUniforms(slot,snapshot.plan.uniformBytes);
      slot.busy=true;const ticket={slot,snapshot,state:'encoding'};
      const list=pending.get(snapshot.encoder)??[];list.push(ticket);pending.set(snapshot.encoder,list);live.add(ticket);
      try {
        const resources={...slot.resources,field:field.createView(),domain};
        if(snapshot.coverage)resources.coverageMask=snapshot.coverage;
        if(snapshot.sky){
          slot.skyDomain??=make(slot.owned,80,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST,'indirect-field-domain-snapshot');
          device.queue.writeBuffer(slot.skyDomain,0,snapshot.sky.domain);
          resources.domain=slot.skyDomain;resources.field=snapshot.sky.view;
        }
        for(const [b,value] of snapshot.scene)if(b!==0)resources['scene:'+b]=value;
        for(const [b,value] of Object.entries(snapshot.targets))resources['indirect:'+b]=value;
        device.queue.writeBuffer(slot.resources['scene:0'],0,snapshot.frame);
        for(const name of uniformPlanes)device.queue.writeBuffer(slot.resources[name],0,packet[name]);
        const groups=runtime.map(({stage,layouts,bindGroups})=>layouts.map((layout,g)=>device.createBindGroup({layout,
          entries:bindGroups[g].entries.map(e=>{
            const role=stage.resources[g+':'+e.binding],value=resources[role];if(!value)throw Error('Missing indirect '+role);
            const resource=e.buffer?(role.startsWith('scene:')&&role!=='scene:0'?value:
              {buffer:value,...(e.buffer.hasDynamicOffset?{offset:0,size:e.buffer.minBindingSize??16}:{})}):value;
            return {binding:e.binding,resource};
          })})));
        for(const tile of snapshot.plan.tiles) {
          // Classify resets each pixel's validity before any load and fully
          // rewrites all active lanes. No full scratch clear per screen tile.
          for(const [prefix,count] of [['view',tile.lanes],['sun',tile.sunSlots],['hit',tile.hitSlots]]) {
            snapshot.encoder.clearBuffer(resources[prefix+'Ready'],0,count*4);
            snapshot.encoder.copyBufferToBuffer(poison,0,resources[prefix+'Results'],0,count*4);
          }
          let pass;
          try {
            pass=snapshot.encoder.beginComputePass({label:'indirect-continuation-tile'});
            for(const [i,step] of runtime.entries()) {
              pass.setPipeline(step.pipeline);
              groups[i].forEach((group,g)=>pass.setBindGroup(g,group,step.dynamicRoles[g].map(()=>tile.offset)));
              const count=step.stage.id==='classify'||step.stage.id==='resolve'?tile.pixels
                :step.stage.id==='sunRoot'?tile.sunSlots:step.stage.id==='hitRoot'?tile.hitSlots:tile.lanes;
              pass.dispatchWorkgroups(Math.ceil(count/64));
            }
            pass.end();pass=null;
          }finally{if(pass)try{pass.end();}catch{}}
        }
        ticket.state='encoded';return true;
      } catch(error){ticket.state='invalid';poisoned.add(snapshot.encoder);throw error;}
    },
    afterSubmit(encoder) {
      if(poisoned.has(encoder))throw Error('Discard invalid indirect encoder');
      const tickets=pending.get(encoder)??[];if(!tickets.length)return Promise.resolve();
      if(tickets.some(t=>t.state!=='encoded'))throw Error('Invalid indirect submission');
      pending.delete(encoder);submitted.add(encoder);for(const t of tickets)t.state='submitted';
      let fence;try{fence=device.queue.onSubmittedWorkDone();}catch(error){fence=Promise.reject(error);}
      const done=Promise.resolve(fence).catch(async error=>{errors.push(error);await device.lost;throw error;})
        .finally(()=>{for(const t of tickets){t.slot.busy=false;live.delete(t);}notify();});
      done.catch(()=>{});return done;
    },
    discard(encoder) {
      if(!encoder || !['object','function'].includes(typeof encoder))return;
      if(submitted.has(encoder))throw Error('Submitted indirect work cannot be discarded');
      poisoned.add(encoder);
      const tickets=pending.get(encoder)??[];pending.delete(encoder);
      for(const t of tickets){t.slot.busy=false;live.delete(t);}notify();
    },
    status(){return {ready:!!runtime&&!closed&&!lost&&!failure&&!errors.length,closed,lost,failure,
      slots:slots.size,busySlots:[...slots].filter(s=>s.busy).length,pendingEncoders:pending.size,
      liveTickets:live.size,nextTag,errors:[...errors]};},
    dispose() {
      if(retirement)return retirement;
      if(pending.size)return Promise.reject(Error('Submit or discard indirect encoders before disposal'));
      closed=true;
      retirement=(async()=>{
        if(preparing)try{await preparing;}catch{}
        while(live.size)await new Promise(resolve=>waiters.add(resolve));
        for(const s of slots){destroy(s.uniformOwned);destroy(s.owned);}slots.clear();destroy(fixedOwned);runtime=null;
        if(errors.length)throw new AggregateError(errors,'Indirect retirement failed');
      })();return retirement;
    },
  });
}

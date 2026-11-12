const copyPolicy=p=>p?{headlamp:p.headlamp,lineLights:p.lineLights}:null;
const errorText=e=>String(e?.message??e);

/** Explicit QA installation only. One RHI, borrowed resources. This proxy never
 * changes frames, uniforms, sources, layouts, cache or dispatch. "canonical"
 * requests retained capabilities; the caller still uploads its actual lights.
 * Install BEFORE rhi/webgpu.js is evaluated: that IIFE captures the factory.
 * A post-renderer-load installation cannot intercept its captured reference.
 */
export function installLocalEmitterRhiReference(window,{now=()=>performance.now()}={}) {
  const registry=window?.EngineWebGPUProPipelines;
  const descriptor=registry&&Object.getOwnPropertyDescriptor(registry,'createWebGPUProRenderPipelines');
  if(!descriptor||typeof descriptor.value!=='function'||!descriptor.configurable||typeof now!=='function')
    throw TypeError('Configurable actual Pro pipeline factory required');
  const original=descriptor.value,frames=[];
  let api=null,mode='candidate',open=null,restored=false,started=false,failure=null,initialPreparation=null;
  const assertInstalled=()=>{if(restored)throw Error('Emitter reference installation closed');};
  function summarize(s){
    return s?{usable:s.usable,changed:s.changed,published:s.published,requiresHistoryReset:s.requiresHistoryReset,
      generation:s.generation,effectivePolicy:copyPolicy(s.effectivePolicy),pipelinePolicy:copyPolicy(s.pipelinePolicy)}:null;
  }
  const factory=new Proxy(original,{async apply(target,thisArg,args){
    assertInstalled();
    if(started)throw Error('Emitter reference supports one actual RHI only');
    started=true;
    const [device,options]=args;
    if(!options||typeof options!=='object'||Array.isArray(options))throw TypeError('Actual Pro options required');
    const start=now();
    try{
      const result=await Reflect.apply(target,thisArg,[device,{...options,localEmitterDemand:true},...args.slice(2)]);
      if(restored)throw Error('Emitter reference restored during construction');
      if(typeof result?.beginLocalEmitterFrame!=='function'||typeof result.whenLocalEmitterPrepared!=='function')
        throw Error('Actual emitter lifecycle API required');
      api=result;
      initialPreparation={mode:'candidate',apiWallMs:now()-start,
        snapshot:summarize(api.getEffectiveLocalEmitterSnapshot?.()),scope:'Initial real factory OFF preparation, before canonical capability request'};
      return new Proxy(result,{get(target,key,receiver){
        if(key==='beginLocalEmitterFrame')return input=>{
          assertInstalled();
          if(!open)throw Error('Emitter reference frame guard is not open');
          if(open.called)throw Error('Emitter reference permits exactly one lifecycle call per frame');
          open.called=true;
          const requested=copyPolicy(input),forwarded=mode==='canonical'?{headlamp:true,lineLights:true}:requested;
          const row={index:open.index,mode,realFrame:input?.realFrame,requested,forwarded:{...forwarded},snapshot:null,error:null};
          open.row=row;frames.push(row);
          try{
            const snapshot=Reflect.apply(target.beginLocalEmitterFrame,target,[{...input,...forwarded}]);
            row.snapshot=summarize(snapshot);return snapshot;
          }catch(error){row.error=errorText(error);failure=row.error;throw error;}
        };
        // All unrelated members, getter descriptors and function identities pass
        // through unchanged. Only the lifecycle call above is intercepted.
        return Reflect.get(target,key,receiver);
      }});
    }catch(error){failure=errorText(error);throw error;}
  }});
  Object.defineProperty(registry,'createWebGPUProRenderPipelines',{...descriptor,value:factory});
  return Object.freeze({
    select(next){
      assertInstalled();if(open)throw Error('Cannot switch emitter role during a frame');
      if(!api)throw Error('Initial candidate preparation must finish before role selection');
      if(!['canonical','candidate'].includes(next))throw TypeError('Unknown emitter reference role');
      mode=next;
    },
    beginFrame(){
      assertInstalled();if(!api||open)throw Error('Emitter reference frame cannot begin');
      open={index:frames.length,called:false,row:null};
    },
    endFrame(){
      assertInstalled();if(!open)throw Error('Emitter reference frame is not open');
      const called=open.called;open=null;
      if(!called)throw Error('Emitter reference frame omitted lifecycle call');
    },
    async whenPrepared(){
      assertInstalled();if(!api)throw Error('Actual emitter API not captured');
      try{return await api.whenLocalEmitterPrepared();}
      catch(error){failure=errorText(error);throw error;}
    },
    snapshot(){
      return structuredClone({qaOnly:true,defaultActivated:false,mode,frameOpen:!!open,state:restored?'restored':failure?'error':api?'ready':started?'constructing':'installed',
        error:failure,initialPreparation,frames,
        scope:'Same actual RHI/resources; capability requests only. Actual uploaded lights are caller-owned. No GPU or performance acceptance implied'});
    },
    restore(){
      if(restored)return;
      if(open)throw Error('Cannot restore emitter factory during a frame');
      if(started&&!api&&!failure)throw Error('Cannot restore emitter factory during construction');
      if(registry.createWebGPUProRenderPipelines!==factory)throw Error('Emitter factory changed by another owner');
      Object.defineProperty(registry,'createWebGPUProRenderPipelines',descriptor);restored=true;
    },
  });
}

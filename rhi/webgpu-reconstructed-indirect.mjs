import {createWebGPUIndirectContinuation} from './webgpu-indirect-continuation.mjs';
import {createIndirectReconstructionWGSL} from '../shaders/webgpu/indirect-reconstruction.mjs';
import {planIndirectContinuation} from '../engine/render/indirect-continuation-plan.mjs';

const uniform={entries:[{binding:0,visibility:4,buffer:{type:'uniform',minBindingSize:512}}]};
const texture=(binding,format,access)=>({binding,visibility:4,storageTexture:{access,format}});
const clearGroups=[uniform,{entries:[texture(0,'rgba16float','read-only'),texture(1,'rgba16float','write-only')]}];
const reconstructGroups=[uniform,{entries:[texture(0,'rgba32float','read-only'),
  ...[1,2,3,4].map(b=>texture(b,'rgba16float','read-only')),texture(5,'rgba16float','write-only'),
  {binding:6,visibility:4,buffer:{type:'storage',minBindingSize:4}}]}];
const clearSource=`struct Frame { values:array<vec4f,32> };
@group(0) @binding(0) var<uniform> frame:Frame;
@group(1) @binding(0) var base:texture_storage_2d<rgba16float,read>;
@group(1) @binding(1) var zero:texture_storage_2d<rgba16float,write>;
@compute @workgroup_size(8,8) fn indirectZeroBaseMain(@builtin(global_invocation_id) gid:vec3u){
 let size=vec2u(frame.values[0].xy);if(any(gid.xy>=size)){return;}
 let pixel=vec2i(gid.xy)+vec2i(i32(frame.values[0].z),0);
 textureStore(zero,pixel,vec4f(0.0,0.0,0.0,textureLoad(base,pixel).a));
}`;

/** Sparse exact camera samples plus conservative spatial reconstruction.
 * Coverage 0 requests exact fill; disabling exactFallback leaves missing GI.
 * Borrow returned coverage resources only until this encoder's fence retires. */
export function createWebGPUReconstructedIndirect({device,compile,maxFrames=3,exactFallback=true,...options}={}){
  if(!device?.queue||typeof compile!=='function'||!Number.isInteger(maxFrames)||maxFrames<1||maxFrames>8||typeof exactFallback!=='boolean')
    throw TypeError('Reconstructed indirect device, compiler and bounded frames required');
  const cache=new Map(),compileInner=role=>async request=>{
    assertOpen();const key=request.code+request.entryPoint+JSON.stringify(request.bindGroups);
    if(cache.has(key))return cache.get(key);
    const pipeline=await compile({...request,label:role+'-'+request.label,assertOpen:()=>{assertOpen();request.assertOpen?.();}});
    assertOpen();cache.set(key,pipeline);return pipeline;
  };
  const inner=createWebGPUIndirectContinuation({...options,device,maxFrames,pixelStride:2,compile:compileInner('sparse')});
  const fallback=exactFallback?createWebGPUIndirectContinuation({...options,device,maxFrames,pixelStride:1,coverageFallback:true,compile:compileInner('fallback')}):null;
  const slots=new Set(),pending=new Map(),live=new Set(),poisoned=new WeakSet(),submitted=new WeakSet(),completions=new WeakMap(),waiters=new Set();
  let ready=false,closed=false,lost=false,failure=null,preparing=null,disposal=null,zeroPipeline,reconstructPipeline;
  const notify=()=>{for(const wake of waiters)wake();waiters.clear();};
  const release=t=>{t.slot.busy=false;live.delete(t);notify();};
  const childrenReady=()=>inner.status().ready&&(!fallback||fallback.status().ready);
  device.lost.then(()=>{lost=true;for(const t of [...live])if(t.state==='quarantined')release(t);});
  const assertOpen=()=>{if(closed||lost)throw Error('Reconstructed indirect closed or lost');};
  const prepare=()=>{
    if(closed||lost)return Promise.reject(Error('Reconstructed indirect closed or lost'));
    if(!preparing)preparing=(async()=>{
      const make=async(code,entryPoint,label,bindGroups)=>{
        const layouts=bindGroups.map(g=>device.createBindGroupLayout(g));
        const pipeline=await compile({code,entryPoint,label,bindGroups,layout:device.createPipelineLayout({bindGroupLayouts:layouts}),assertOpen});
        assertOpen();if(!pipeline)throw Error('Missing reconstruction pipeline');
        return {pipeline,layouts:layouts.map((l,i)=>pipeline.getBindGroupLayout?.(i)??l)};
      };
      zeroPipeline=await make(clearSource,'indirectZeroBaseMain','indirect-zero-base',clearGroups);
      reconstructPipeline=await make(createIndirectReconstructionWGSL(),'indirectReconstructMain','indirect-reconstruction',reconstructGroups);
      await inner.prepare();assertOpen();await fallback?.prepare();assertOpen();ready=true;
    })().catch(error=>{failure=error;throw error;});
    preparing.catch(()=>{});return preparing;
  };
  const destroy=s=>{s.coverage?.destroy();s.sparse?.destroy();s.zero?.destroy();s.frame?.destroy();};
  const acquire=(width,height,viewPixels)=>{
    let s=[...slots].find(s=>!s.busy);
    if(!s&&slots.size>=maxFrames)return null;
    if(s&&(s.width!==width||s.height!==height||s.viewPixels!==viewPixels)){slots.delete(s);destroy(s);s=null;}
    if(!s){
      s={width,height,viewPixels,busy:false};
      try{
        s.frame=device.createBuffer({label:'reconstructed-indirect-frame',size:512,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
        const spec={size:[width,height],format:'rgba16float',usage:GPUTextureUsage.STORAGE_BINDING|GPUTextureUsage.COPY_SRC|GPUTextureUsage.COPY_DST};
        s.zero=device.createTexture({...spec,label:'indirect-zero-base'});s.sparse=device.createTexture({...spec,label:'indirect-sparse-radiance'});
        s.coverage=device.createBuffer({label:'indirect-reconstruction-coverage',size:viewPixels*4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC|GPUBufferUsage.COPY_DST});
        slots.add(s);
      }catch(error){destroy(s);throw error;}
    }
    return s;
  };
  const dispatch=(encoder,step,frame,resources,width,height)=>{
    const groups=[device.createBindGroup({layout:step.layouts[0],entries:[{binding:0,resource:{buffer:frame}}]}),
      device.createBindGroup({layout:step.layouts[1],entries:resources.map((resource,binding)=>({binding,resource}))})];
    let pass;try{pass=encoder.beginComputePass({label:step===zeroPipeline?'indirect-zero-base':'indirect-reconstruction'});
      pass.setPipeline(step.pipeline);groups.forEach((g,i)=>pass.setBindGroup(i,g));pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));pass.end();pass=null;
    }finally{if(pass)try{pass.end();}catch{}}
  };
  return Object.freeze({prepare,
    encode(input){
      assertOpen();if(!ready||failure||!childrenReady())return null;
      const {encoder,width,height,targetWidth,targetHeight,uniforms,views,renderOrigin}=input;
      if(!encoder||poisoned.has(encoder)||submitted.has(encoder))throw Error('Fresh reconstructed indirect encoder required');
      const maxTexture=device.limits?.maxTextureDimension2D??16384;
      const maxBuffer=Math.min(device.limits?.maxBufferSize??256*1024*1024,device.limits?.maxStorageBufferBindingSize??128*1024*1024);
      if(![width,height,targetWidth,targetHeight].every(v=>Number.isSafeInteger(v)&&v>0&&v<=maxTexture)
        ||width*height*4>maxBuffer||!(uniforms instanceof Float32Array)||![124,128].includes(uniforms.length)
        ||!uniforms.every(Number.isFinite)||uniforms[0]!==width||uniforms[1]!==height||!Number.isInteger(uniforms[2])
        ||uniforms[2]<0||uniforms[2]+width>targetWidth||height>targetHeight||uniforms[107]!==0||![-1,1].includes(uniforms[119])
        ||!Array.isArray(renderOrigin)||renderOrigin.length!==3||!renderOrigin.every(Number.isFinite))throw TypeError('Exact bounded full-view reconstruction snapshot required');
      const sources=[views?.gbufHit0View,views?.gbufHit1View,views?.gbufHit2View,views?.gbufHit3View,views?.fxScratchView];
      if(sources.some(v=>!v)||!views?.fxTempView||sources.includes(views.fxTempView))throw TypeError('Distinct reconstruction source/destination views required');
      inner.validateInput(input);
      if(fallback)planIndirectContinuation({width,height,alignment:device.limits?.minUniformBufferOffsetAlignment??256,
        maxTiles:options.maxTiles??4096,maxBufferSize:device.limits?.maxBufferSize??256*1024*1024});
      const slot=acquire(targetWidth,targetHeight,width*height);if(!slot)return null;
      const frame=new Float32Array(128);frame.set(uniforms);slot.busy=true;
      const ticket={slot,state:'encoding',sources:[...sources,views.fxTempView]};live.add(ticket);
      const tickets=pending.get(encoder)??[];tickets.push(ticket);pending.set(encoder,tickets);
      try{
        device.queue.writeBuffer(slot.frame,0,frame);
        const zero=slot.zero.createView(),sparse=slot.sparse.createView();
        const coverage={buffer:slot.coverage,width,height};
        fallback?.validateInput({...input,uniforms:frame,coverage});
        dispatch(encoder,zeroPipeline,slot.frame,[views.fxScratchView,zero],width,height);
        if(!inner.encode({...input,uniforms:frame,views:{...views,fxScratchView:zero,fxTempView:sparse}}))throw Error('Discard partially encoded reconstruction: sparse owner capacity unavailable');
        dispatch(encoder,reconstructPipeline,slot.frame,[...sources.slice(0,3),sparse,views.fxScratchView,views.fxTempView,{buffer:slot.coverage}],width,height);
        if(fallback&&!fallback.encode({...input,uniforms:frame,coverage}))throw Error('Discard partially encoded reconstruction: exact fallback capacity unavailable');
        ticket.state='encoded';return Object.freeze({coverageBuffer:slot.coverage,sparseTexture:slot.sparse,width,height,exactFallback});
      }catch(error){poisoned.add(encoder);throw error;}
    },
    afterSubmit(encoder){
      if(poisoned.has(encoder))throw Error('Discard failed reconstructed indirect encoder');
      if(completions.has(encoder))return completions.get(encoder);
      const tickets=pending.get(encoder);if(!tickets)return Promise.resolve();
      pending.delete(encoder);submitted.add(encoder);for(const t of tickets)t.state='submitted';
      const jobs=[];for(const owner of [inner,fallback].filter(Boolean))try{jobs.push(owner.afterSubmit(encoder));}catch(error){jobs.push(Promise.reject(error));}
      const fence=Promise.allSettled(jobs).then(results=>{const errors=results.filter(r=>r.status==='rejected').map(r=>r.reason);
        if(errors.length===1)throw errors[0];if(errors.length)throw new AggregateError(errors,'Reconstruction owner retirement failed');});
      const done=fence.then(()=>{for(const t of tickets)release(t);},error=>{
        failure=error;for(const t of tickets){t.state='quarantined';if(lost)release(t);}throw error;
      });completions.set(encoder,done);done.catch(()=>{});return done;
    },
    discard(encoder){
      if(!encoder)return;if(submitted.has(encoder))throw Error('Submitted reconstruction cannot discard');
      poisoned.add(encoder);const errors=[];for(const owner of [inner,fallback].filter(Boolean))try{owner.discard(encoder);}catch(e){errors.push(e);}
      for(const t of pending.get(encoder)??[])release(t);pending.delete(encoder);if(errors.length)throw new AggregateError(errors,'Reconstruction discard failed');
    },
    status(){return {ready:ready&&!closed&&!lost&&!failure&&childrenReady(),closed,lost,failure,slots:slots.size,
      busySlots:[...slots].filter(s=>s.busy).length,pendingEncoders:pending.size,liveTickets:live.size,exactFallback,inner:inner.status(),fallback:fallback?.status()??null};},
    dispose(){
      if(pending.size)return Promise.reject(Error('Submit or discard reconstruction encoders before disposal'));
      if(disposal)return disposal;closed=true;
      disposal=(async()=>{if(preparing)try{await preparing;}catch{}
        const results=await Promise.allSettled([inner.dispose(),fallback?.dispose()]);
        const errors=results.filter(r=>r.status==='rejected').map(r=>r.reason);
        while(live.size)await new Promise(resolve=>waiters.add(resolve));
        for(const s of slots)destroy(s);slots.clear();cache.clear();ready=false;
        if(errors.length)throw new AggregateError(errors,'Reconstruction disposal failed');
      })();disposal.catch(()=>{});return disposal;
    },
  });
}

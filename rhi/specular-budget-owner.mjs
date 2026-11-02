import {createSpecularRayBudget as defaultRayBudget,packSpecularRayBudgetPhase as defaultPhase} from '../shaders/webgpu/specular-ray-budget.mjs';
import {createSpecularBudgetAdmission as defaultAdmission,createSpecularBudgetExport as defaultExport,packSpecularBudgetParams as defaultParams} from '../shaders/webgpu/specular-budget-admission.mjs';
import {packSpecularSignalExport} from '../shaders/webgpu/specular-signal-export.mjs';

/** Experimental dry/full-mono source-attested budget. Scene submission stays
 * caller-owned; this owner encodes INSIDE the normal production frame timer. */
export async function createSpecularBudgetOwner({device,context,sources,manifest,signal,factories={},onStatus=()=>{}}){
  if(signal?.aborted)throw Error('Budget preparation aborted');
  const revision=new URL(import.meta.url).search;
  if(!Object.keys(factories).length&&revision){
    factories={...await import(new URL('../shaders/webgpu/specular-ray-budget.mjs'+revision,import.meta.url)),
      ...await import(new URL('../shaders/webgpu/specular-budget-admission.mjs'+revision,import.meta.url))};
  }
  const createSpecularRayBudget=factories.createSpecularRayBudget??defaultRayBudget;
  const packSpecularRayBudgetPhase=factories.packSpecularRayBudgetPhase??defaultPhase;
  const createSpecularBudgetAdmission=factories.createSpecularBudgetAdmission??defaultAdmission;
  const createSpecularBudgetExport=factories.createSpecularBudgetExport??defaultExport;
  const packSpecularBudgetParams=factories.packSpecularBudgetParams??defaultParams;
  const stageNames=['prepare','expand','lighting','solar-lighting','compose'];
  if(context.options.recordStride!==384||context.options.stages.length!==5||manifest.primaryWater!==false)
    throw Error('Dry compact five-stage transport required');
  const resources=[],retired=[],transients=new Set();let closed=false,current,nonce=0,mode='full',compare=false,disposal,failed=null,cachedVariants=0;
  function fail(error){if(closed)return;failed=String(error?.message??error);mode='full';compare=false;
    onStatus({disabled:true,mode:'full',error:failed});}
  const gpuError=event=>fail(event.error);
  device.addEventListener?.('uncapturederror',gpuError);
  const variants={},variantSet=new Set(),originalIdentities=new Map(),sourceAttestations=[];
  const hash=async code=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code))),v=>v.toString(16).padStart(2,'0')).join('');
  const own=resource=>{resources.push(resource);return resource;};
  const uniform=(size,label)=>own(device.createBuffer({size,label,usage:64|8}));
  const layout=entries=>device.createBindGroupLayout({entries});
  const sampled=(binding,uint=false)=>({binding,visibility:4,texture:{sampleType:uint?'uint':'unfilterable-float'}});
  const output=(binding,format)=>({binding,visibility:4,storageTexture:{access:'write-only',format}});
  const u=(binding=0,size=64)=>({binding,visibility:4,buffer:{type:'uniform',minBindingSize:size}});
  const budgetEntries=[u(0,16),sampled(1,true),sampled(2)],budgetLayout=layout(budgetEntries);
  const cacheKey=Symbol.for('air.specular-budget.pipeline-cache.v1');
  let cache=device[cacheKey];
  if(!cache){cache=new WeakMap();try{Object.defineProperty(device,cacheKey,{value:cache});}catch{/* Cache is optional on nonextensible hosts. */}}
  async function pipeline(code,entryPoint,bindGroupLayouts,label,constants){
    if(closed||signal?.aborted||failed)throw Error(failed||'Budget owner closed');onStatus({compiling:label});
    device.pushErrorScope('validation');const module=device.createShaderModule({code,label});
    const scope=device.popErrorScope(),info=await module.getCompilationInfo(),error=await scope;
    const messages=info.messages.filter(m=>m.type==='error').map(m=>m.message);
    if(error||messages.length)throw Error(label+': '+(error?.message||messages.join('\n')));
    const start=performance.now();
    const value=await device.createComputePipelineAsync({label,
      layout:device.createPipelineLayout({bindGroupLayouts}),compute:{module,entryPoint,constants}});
    if(closed||signal?.aborted||failed)throw Error(failed||'Budget owner closed during compilation');
    onStatus({ready:label,pipelineMs:performance.now()-start});return value;
  }
  try{
    const prepared=[];
    for(let i=0;i<5;i++){
      const id=context.options.stages[i].id,original=context.pipelines[id],record=sources.get(original);
      originalIdentities.set(id,original);
      if(!record)throw Error('Actual active pipeline source unavailable: '+id);
      const transformed=createSpecularRayBudget({code:record.code,stage:stageNames[i],primaryWater:false});
      sourceAttestations.push(Object.freeze({id,originalSHA256:await hash(record.code),budgetSHA256:await hash(transformed.code)}));
      prepared.push({id,original,record,transformed});
    }
    const codes=createSpecularBudgetAdmission(),exported=createSpecularBudgetExport(manifest);
    const layouts={
      classify:layout([u(),sampled(1),sampled(2),sampled(3),output(4,'r32uint')]),
      admit:layout([u(),sampled(1),sampled(2,true),sampled(3),sampled(4),output(5,'r32uint')]),
      reconstruct:layout([u(),sampled(1),sampled(2),sampled(3),sampled(4),sampled(5,true),sampled(6,true),output(7,'rgba32float'),output(8,'r32uint')]),
      export:layout([{binding:0,visibility:4,buffer:{type:'read-only-storage'}},u(1,32),
        output(2,'rgba32float'),output(3,'r32uint'),output(4,'rgba32float'),output(5,'rgba32float'),sampled(6,true)]),
      copy:layout([sampled(0),output(1,'rgba16float')]),
    };
    const programs={
      classify:await pipeline(codes.classify,'classifyBudget',[layouts.classify],'budget-classify'),
      admit:await pipeline(codes.admit,'admitBudget',[layouts.admit],'budget-admit-approximate'),
      reconstruct:await pipeline(codes.reconstruct,'reconstructSpecular',[layouts.reconstruct],'budget-reconstruct'),
      export:await pipeline(exported.code,exported.abi.entryPoint,[layouts.export],'budget-export'),
      copy:await pipeline(codes.copy,'copyField',[layouts.copy],'budget-copy-reference'),
    };
    for(const {id,original,record,transformed} of prepared){
      const key=await hash(transformed.code)+JSON.stringify(budgetEntries);
      let versions=cache.get(original);if(!versions){versions=new Map();cache.set(original,versions);}
      if(versions.has(key)){variants[id]=versions.get(key);cachedVariants++;onStatus({ready:'budget-'+id,cached:true});}
      else{variants[id]=await pipeline(transformed.code,record.entryPoint,
          [0,1,2].map(n=>original.getBindGroupLayout(n)).concat(budgetLayout),'budget-'+id,record.constants);
        versions.set(key,variants[id]);if(versions.size>4)versions.delete(versions.keys().next().value);}
      variantSet.add(variants[id]);
    }
    const phaseBuffers=[0,1,2].map(n=>{const b=uniform(16,'budget-phase-'+n);device.queue.writeBuffer(b,0,packSpecularRayBudgetPhase(n));return b;});
    const group=(bgl,entries)=>device.createBindGroup({layout:bgl,entries});
    const bind=(binding,resource)=>({binding,resource});
    const view=texture=>texture.createView();
    const texture=(size,format,label)=>device.createTexture({size,format,label,usage:15});
    function allocate(width,height){
      if(current?.width===width&&current.height===height)return current;
      if(current)retired.push(...current.owned);
      const owned=[],make=(size,format,label)=>{const t=texture(size,format,label);owned.push(t);return t;};
      const coarse=[Math.ceil(width/2),Math.ceil(height/2)],full=[width,height];
      const r={width,height,coarse,owned,signal:make(coarse,'rgba32float','budget-signal'),
        tags:make(coarse,'r32uint','budget-completion'),secondary:make(coarse,'rgba32float','budget-secondary'),
        identity:make(coarse,'rgba32float','budget-identity'),admission:make(coarse,'r32uint','budget-admission'),
        repair:make(full,'r32uint','budget-repair'),radiance:make(full,'rgba32float','budget-reconstructed'),
        params:device.createBuffer({size:64,usage:64|8}),tileParams:new Map()};owned.push(r.params);
      r.budgetGroups=phaseBuffers.map(buffer=>group(budgetLayout,[bind(0,{buffer}),bind(1,view(r.repair)),bind(2,view(r.radiance))]));
      current=r;return r;
    }
    function dispatch(encoder,name,bg,width,height){const pass=encoder.beginComputePass({label:'specular-budget-'+name});
      try{pass.setPipeline(programs[name]);pass.setBindGroup(0,bg);pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(height/8));}finally{pass.end();}}
    function proxy(encoder,budgetGroup){return new Proxy(encoder,{get(target,key){
      if(key==='beginComputePass')return descriptor=>{const pass=target.beginComputePass(descriptor);let bound=false;
        return new Proxy(pass,{get(p,k){if(k==='setPipeline')return value=>{p.setPipeline(value);
          if(variantSet.has(value)&&!bound){p.setBindGroup(3,budgetGroup);bound=true;}};
          const value=Reflect.get(p,k,p);return typeof value==='function'?value.bind(p):value;}});};
      const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});}
    function encode(encoder,args,canonical){
      if(closed)throw Error('Budget owner disposed');
      const [,original,scene,effects,width,height,slot,extra={}]=args;
      if(failed){onStatus({fallback:true,reason:failed});context.owner.encode(...args);return;}
      if(slot!==0||width!==canonical.targetWidth||height!==canonical.targetHeight||extra.prepareIndirect||extra.afterTile){
        onStatus({fallback:true,reason:'Budget prototype requires one full mono direct view'});
        context.owner.encode(...args);return;
      }
      if([...originalIdentities].some(([id,pipeline])=>original[id]!==pipeline)){
        onStatus({fallback:true,reason:'Active source bank changed; prepare the budget again'});
        context.owner.encode(...args);return;
      }
      if(mode==='full'&&!compare){context.owner.encode(...args);return;}
      if(nonce===0xffffffff){if(current)retired.push(...current.owned);current=null;nonce=0;}
      const params=packSpecularBudgetParams({size:[width,height],nonce:++nonce});
      const r=allocate(width,height),pixels=width*height;
      device.queue.writeBuffer(r.params,0,params);
      const pipelines={...original,...variants},invoke=(phase,options=extra)=>context.owner.encode(proxy(encoder,r.budgetGroups[phase]),
        pipelines,scene,effects,width,height,slot,options);
      let capture=null;
      function copyTo(name){const t=texture([width,height],'rgba16float',name);transients.add(t);const bg=group(layouts.copy,[bind(0,canonical.fxTempView),bind(1,view(t))]);
        dispatch(encoder,'copy',bg,width,height);return t;}
      if(compare){const kind=compare;compare=false;
        context.owner.encode(...args);
        capture={width,height,reference:copyTo('budget-reference'),buffers:[],textures:[],pixels,nonce,kind};}
      if(capture?.kind==='control')invoke(0);
      else{
      const primary=[canonical.gbufHit0View,canonical.gbufHit1View,canonical.gbufHit2View];
      dispatch(encoder,'classify',group(layouts.classify,[bind(0,{buffer:r.params}),...primary.map((resource,i)=>bind(i+1,resource)),bind(4,view(r.repair))]),width,height);
      if(capture){capture.eligibility=texture([width,height],'r32uint','budget-eligibility-snapshot');
        capture.textures.push(capture.eligibility);transients.add(capture.eligibility);
        encoder.copyTextureToTexture({texture:r.repair},{texture:capture.eligibility},[width,height]);}
      invoke(1,{...extra,afterTile(pass,{scratch,tile,plan,indirect}){
        if(indirect)throw Error('Indirect export cannot publish completion');
        let buffer=r.tileParams.get(tile.dynamicOffset);
        if(!buffer){buffer=device.createBuffer({size:32,usage:64|8});r.tileParams.set(tile.dynamicOffset,buffer);r.owned.push(buffer);}
        device.queue.writeBuffer(buffer,0,packSpecularSignalExport({tile:[tile.x,tile.y,tile.width,tile.height],viewSize:[width,height],nonce}));
        const bg=group(layouts.export,[bind(0,{buffer:scratch}),bind(1,{buffer}),bind(2,view(r.signal)),bind(3,view(r.tags)),
          bind(4,view(r.secondary)),bind(5,view(r.identity)),bind(6,view(r.repair))]);
        pass.setPipeline(programs.export);pass.setBindGroup(0,bg);pass.dispatchWorkgroups(tile.workgroupsX,tile.workgroupsY);
      }});
      dispatch(encoder,'admit',group(layouts.admit,[bind(0,{buffer:r.params}),bind(1,view(r.signal)),bind(2,view(r.tags)),
        bind(3,view(r.secondary)),bind(4,view(r.identity)),bind(5,view(r.admission))]),...r.coarse);
      dispatch(encoder,'reconstruct',group(layouts.reconstruct,[bind(0,{buffer:r.params}),bind(1,view(r.signal)),
        ...primary.map((resource,i)=>bind(i+2,resource)),bind(5,view(r.tags)),bind(6,view(r.admission)),
        bind(7,view(r.radiance)),bind(8,view(r.repair))]),width,height);
      invoke(2);
      }
      if(capture){capture.candidate=copyTo('budget-candidate');capture.textures.push(capture.reference,capture.candidate);
        for(const [key,t,bpp,w,h] of [['reference',capture.reference,8,width,height],['candidate',capture.candidate,8,width,height],
          ...(capture.kind==='control'?[]:[['repair',r.repair,4,width,height],['eligibility',capture.eligibility,4,width,height],['admission',r.admission,4,...r.coarse],['tags',r.tags,4,...r.coarse]])]){
          const row=Math.ceil(w*bpp/256)*256,b=device.createBuffer({size:row*h,usage:1|8});capture.buffers.push(b);transients.add(b);
          device.queue.writeBuffer(b,0,new Uint32Array(row*h/4).fill(key==='reference'?0x7e227e22:key==='candidate'?0x7e117e11:0xffffffff));
          capture[key+'Read']={buffer:b,row,w,h};encoder.copyTextureToBuffer({texture:t},{buffer:b,bytesPerRow:row},[w,h]);
        }
        pending.push(capture);
      }
    }
    const pending=[];
    function half(word){const s=word&0x8000?-1:1,e=(word>>>10)&31,f=word&1023;
      return s*(e===0?2**-14*f/1024:e===31?(f?NaN:Infinity):2**(e-15)*(1+f/1024));}
    async function afterSubmit(){
      const old=retired.splice(0),captures=pending.splice(0);
      if(!old.length&&!captures.length)return;
      try{await device.queue.onSubmittedWorkDone();}catch(error){fail(error);
        for(const r of old)r.destroy();for(const c of captures)for(const r of [...c.buffers,...c.textures]){r.destroy();transients.delete(r);}throw error;}
      for(const r of old)r.destroy();
      for(const c of captures)try{
        for(const b of c.buffers)await b.mapAsync(1);
        const a=new Uint16Array(c.referenceRead.buffer.getMappedRange()),b=new Uint16Array(c.candidateRead.buffer.getMappedRange());
        let maxAbs=0,sumSquare=0,colorDiff=0,alphaDiff=0,invalid=0,nonzeroReference=0;
        for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++)for(let k=0;k<4;k++){
          const n=y*c.referenceRead.row/2+x*4+k,m=y*c.candidateRead.row/2+x*4+k;
          const av=half(a[n]),bv=half(b[m]);if(!Number.isFinite(av)||!Number.isFinite(bv)){invalid++;continue;}
          if(k===3){if(a[n]!==b[m])alphaDiff++;continue;}
          if(av!==0)nonzeroReference++;
          const d=Math.abs(av-bv);maxAbs=Math.max(maxAbs,d);sumSquare+=d*d;if(a[n]!==b[m])colorDiff++;
        }
        let repair=0,admitted=0,completed=0,eligible=0,reusedFollowers=0;const diagnosticWords={};
        if(c.kind!=='control')for(const [name,callback] of [['repair',v=>{if(v!==0&&v!==1)invalid++;if(v!==0)repair++;}],
          ['admission',v=>{if(v!==0&&v!==c.nonce)invalid++;if(v===c.nonce)admitted++;}],['tags',v=>{if(v!==0&&v!==c.nonce)invalid++;if(v===c.nonce)completed++;}]]){
          const r=c[name+'Read'],words=new Uint32Array(r.buffer.getMappedRange());diagnosticWords[name]=words;
          for(let y=0;y<r.h;y++)for(let x=0;x<r.w;x++)callback(words[y*r.row/4+x]);
        }
        if(c.kind!=='control'){
          const e=c.eligibilityRead,m=c.repairRead,ew=new Uint32Array(e.buffer.getMappedRange()),mw=diagnosticWords.repair;
          for(let y=0;y<c.height;y++)for(let x=0;x<c.width;x++){
            const value=ew[y*e.row/4+x];if(value!==0&&value!==1)invalid++;
            if(value===0){eligible++;if(mw[y*m.row/4+x]===0&&(x%2!==0||y%2!==0))reusedFollowers++;}
          }
        }
        const rms=Math.sqrt(sumSquare/(c.pixels*3));
        const pass=!failed&&invalid===0&&alphaDiff===0&&nonzeroReference>0
          &&(c.kind==='control'?colorDiff===0:maxAbs<=.02&&rms<=.001&&completed>0&&admitted>0&&reusedFollowers>0);
        if(!pass)fail('Fixed-view '+c.kind+' gate failed; full reference restored');
        onStatus({comparison:true,kind:c.kind,sources:sourceAttestations,cachedVariants,timingExcluded:true,validationError:failed,
          qualityGate:{maxAbs:.02,rms:.001},pass,
          approximate:c.kind!=='control',width:c.width,height:c.height,maxAbs,
          rms,colorDiff,alphaDiff,invalid,nonzeroReference,repairPixels:repair,eligiblePixels:eligible,reusedFollowers,admittedCells:admitted,completedCoarse:completed,
          scope:'Fixed-view HDR before atmosphere/character/optics; not moving-camera/all-scenes quality or GPU-cost acceptance.'});
      }catch(error){fail(error);onStatus({comparison:false,error:String(error.stack)});}
      finally{for(const b of c.buffers){b.unmap();b.destroy();transients.delete(b);}for(const t of c.textures){t.destroy();transients.delete(t);}}
    }
    return Object.freeze({encode(...args){try{return encode(...args);}catch(error){fail(error);throw error;}},afterSubmit,fail,getStatus(){return{mode,cachedVariants,sources:sourceAttestations.slice(),ready:!closed&&!failed};},setMode(value){if(!['full','budget'].includes(value))throw Error('Unknown budget mode');if(failed)return false;mode=value;return true;},
      requestCompare(kind='budget'){if(!['budget','control'].includes(kind))throw Error('Unknown comparison');compare=kind;},dispose(){if(disposal)return disposal;closed=true;
        device.removeEventListener?.('uncapturederror',gpuError);
        disposal=Promise.resolve().then(async()=>{try{await device.queue.onSubmittedWorkDone();}finally{
        for(const r of resources)r.destroy();for(const r of current?.owned??[])r.destroy();for(const r of retired.splice(0))r.destroy();
        for(const r of transients)r.destroy();transients.clear();pending.length=0;}});return disposal;}});
  }catch(error){device.removeEventListener?.('uncapturederror',gpuError);for(const r of resources)r.destroy();throw error;}
}

function policy(value) {
  if(!value||typeof value!=='object'||typeof value.headlamp!=='boolean'||typeof value.lineLights!=='boolean')
    throw TypeError('Explicit emitter policy required');
  return Object.freeze({headlamp:value.headlamp,lineLights:value.lineLights});
}
const key=p=>`${Number(p.headlamp)}${Number(p.lineLights)}`;
const samePasses=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);

/** Pure OFF integration primitive. Bank identities and pipeline handles are
 * borrowed, never destroyed here. Callers must render the snapshot's bank, not
 * a newly requested bank, and must not dispatch when usable=false. Uniforms,
 * lens contributions and temporal reset must follow this SAME snapshot.
 * prepare receives {signal}; abort is advisory, not GPU compiler cancellation.
 */
export function createLocalEmitterVariantOwner({prepare}={}) {
  if(typeof prepare!=='function')throw TypeError('Emitter prepare callback required');
  const banks=new Map(),jobs=new Set(),controller=new AbortController();
  let closed=false,generation=0,requested=null,active=null,snapshot=null,disposeJob=null;
  const off=Object.freeze({headlamp:false,lineLights:false});
  const rowsFor=bank=>{
    if(!banks.has(bank))banks.set(bank,new Map());
    return banks.get(bank);
  };
  function rowFor(bank,pass,p){
    const rows=rowsFor(bank);
    if(!rows.has(pass))rows.set(pass,new Map());
    const variants=rows.get(pass),id=key(p);
    if(variants.has(id))return variants.get(id);
    const row={state:'pending',value:null,error:null};variants.set(id,row);
    const job=Promise.resolve().then(()=>{
      if(closed)throw Error('Emitter owner disposed');
      return prepare(bank,pass,p,{signal:controller.signal});
    }).then(value=>{
      if(value===null||value===undefined)throw Error('Emitter prepare returned no pipeline');
      row.state='ready';row.value=value;
    }).catch(error=>{row.state='error';row.error=error;});
    row.promise=job;
    jobs.add(job);job.then(()=>jobs.delete(job));
    return row;
  }
  function status(){
    const rows=requested?.rows??[],failures=rows.filter(r=>r.row.state==='error');
    return Object.freeze({state:closed?'disposed':failures.length?'error':snapshot?.published?'ready':requested?'preparing':'idle',
      generation,requested:requested?.policy??null,active:active?.policy??null,
      error:failures.length?Object.freeze(failures.map(r=>Object.freeze({passId:r.pass,error:r.row.error}))):null,
      pendingJobs:jobs.size,resourceOwnership:'borrowed; caller owns pipelines and banks'});
  }
  function close(){
    if(disposeJob)return disposeJob;
    closed=true;generation++;controller.abort();snapshot=null;active=null;requested=null;
    disposeJob=Promise.allSettled([...jobs]).then(()=>{banks.clear();});
    return disposeJob;
  }
  return Object.freeze({
    /** Generated/skipped frames return the identical previous snapshot, ignoring
     * demands. One caller invocation must represent all stereo views.
     */
    beginFrame({realFrame,bank,requiredPasses,policy:nextPolicy,fallbackPipelines=null}={}){
      if(closed)throw Error('Emitter owner disposed');
      if(typeof realFrame!=='boolean')throw TypeError('Explicit real-frame admission required');
      if(!realFrame)return snapshot;
      if((typeof bank!=='object'&&typeof bank!=='function')||bank===null)throw TypeError('Bank identity object required');
      if(!Array.isArray(requiredPasses)||!requiredPasses.length||requiredPasses.length>64
        ||requiredPasses.some(p=>typeof p!=='string'||!p.length)||new Set(requiredPasses).size!==requiredPasses.length)
        throw TypeError('Nonempty unique required leaf set required');
      const passes=[...requiredPasses].sort(),p=policy(nextPolicy);
      if(!requested||requested.bank!==bank||key(requested.policy)!==key(p)||!samePasses(requested.passes,passes)){
        generation++;
        requested={bank,passes,policy:p,generation,rows:passes.map(pass=>({pass,row:rowFor(bank,pass,p)}))};
      }
      const target=requested,ready=target.rows.every(r=>r.row.state==='ready');
      let changed=false;
      if(ready&&target.generation===generation){
        changed=!active||active.bank!==bank||key(active.policy)!==key(p)||!samePasses(active.passes,passes);
        active={bank,passes,policy:p,pipelines:Object.freeze(target.rows.map(r=>Object.freeze({passId:r.pass,pipeline:r.row.value})))};
      }else if((!active||active.bank!==bank||passes.some(pass=>!active.passes.includes(pass)))&&fallbackPipelines!==null){
        // Caller certifies these are READY absence-policy handles for this exact
        // bank. Keep the requested ON cache/jobs intact; fallback is publication,
        // not a replacement demand or an asynchronous switch.
        if(!Array.isArray(fallbackPipelines)||fallbackPipelines.length!==passes.length
          ||passes.some(pass=>fallbackPipelines.filter(r=>r?.passId===pass&&r.pipeline!=null).length!==1))
          throw TypeError('Complete ready OFF fallback set required');
        active={bank,passes,policy:off,pipelines:Object.freeze(passes.map(pass=>Object.freeze({
          passId:pass,pipeline:fallbackPipelines.find(r=>r.passId===pass).pipeline})))};
        changed=true;
      }
      const effective=active?Object.freeze({headlamp:active.policy.headlamp&&p.headlamp,lineLights:active.policy.lineLights&&p.lineLights}):off;
      const effectiveChanged=!!snapshot&&key(snapshot.effectivePolicy)!==key(effective);
      const usable=!!active&&active.bank===bank&&passes.every(pass=>active.passes.includes(pass));
      snapshot=Object.freeze({generation,bank:active?.bank??null,requestedBank:bank,
        effectivePolicy:effective,pipelinePolicy:active?.policy??null,pipelines:active?.pipelines??Object.freeze([]),
        usable,published:ready,changed,effectiveChanged,requiresHistoryReset:changed||effectiveChanged});
      return snapshot;
    },
    getSnapshot:()=>snapshot,
    getStatus:status,
    async whenPrepared(){
      if(closed)throw Error('Emitter owner disposed');
      const target=requested;
      if(!target)throw Error('Emitter demand not captured');
      await Promise.all(target.rows.map(r=>r.row.promise));
      if(closed)throw Error('Emitter owner disposed');
      const failure=target.rows.find(r=>r.row.state==='error');
      if(failure)throw failure.row.error;
      return target.generation===generation;
    },
    /** Stops admission/publication immediately, drains all existing preparation
     * jobs before resolving. A nonsettling compiler promise can delay disposal.
     */
    dispose:close,
    abort:close,
  });
}

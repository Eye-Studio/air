/** OFF host lifecycle adapter. Call update outside frames; RHI owns GPU retirement. */
export function createSolarHistorySession({rhi,onError=()=>{}}={}) {
  if (!['createAtmosphereSolarHistoryPass','releaseAtmosphereSolarHistoryPass','getCoreCompilationStatus']
    .every(name=>typeof rhi?.[name]==='function') || typeof onError!=='function')
    throw TypeError('Solar history RHI and error callback required');
  const key=new Uint8Array([1]),owned=new Set();
  let desired=null,active=null,activeSpec=null,job=null,closed=false,closing=null;
  let failedSpec=null,error=null,phase='idle';
  const sunValues=new Float32Array(3),sunBits=new Uint32Array(sunValues.buffer),previousSun=new Uint32Array(3);
  let sunStableFrames=0,observedSun=false;
  function stableSun(direction){
    if(direction===undefined){observedSun=false;sunStableFrames=0;return true;}
    if(!direction||!Number.isFinite(direction.x)||!Number.isFinite(direction.y)||!Number.isFinite(direction.z))throw TypeError('Finite Sun direction required');
    sunValues[0]=direction.x;sunValues[1]=direction.y;sunValues[2]=direction.z;
    if(!Number.isFinite(sunValues[0])||!Number.isFinite(sunValues[1])||!Number.isFinite(sunValues[2]))throw TypeError('Finite packed Sun direction required');
    const sameSun=observedSun&&sunBits[0]===previousSun[0]&&sunBits[1]===previousSun[1]&&sunBits[2]===previousSun[2];
    sunStableFrames=sameSun?Math.min(12,sunStableFrames+1):1;observedSun=true;previousSun.set(sunBits);
    return sunStableFrames>=12;
  }
  const same=(a,b)=>a===b||!!a&&!!b&&a.width===b.width&&a.height===b.height&&a.sourceKey===b.sourceKey;
  const report=(reason,spec)=>{
    error=reason;failedSpec=spec;phase='failed';
    try { onError(reason); } catch { /* Diagnostics cannot interrupt retirement. */ }
  };
  async function release(owner) {
    phase='retiring';active=null;activeSpec=null;
    await rhi.releaseAtmosphereSolarHistoryPass(owner);
    owned.delete(owner);
  }
  async function run() {
    while (!closed) {
      const target=desired;
      let attempted=target;
      if (target && same(target,failedSpec)) return;
      if (active && same(activeSpec,target) && active.isSourceCurrent()) { phase='ready';return; }
      try {
        for (const owner of owned) await release(owner);
        if (closed) return;
        if (!desired) { phase='idle';return; }
        const spec=desired;
        attempted=spec;
        if (same(spec,failedSpec)) { phase='failed';return; }
        phase='preparing';
        const owner=await rhi.createAtmosphereSolarHistoryPass({width:spec.width,height:spec.height,
          trackSceneContent:true,manageSubmission:true,projectUniforms:true});
        if (!owner || typeof owner.isSourceCurrent!=='function') {
          if(owner)owned.add(owner);
          throw Error('Prepared solar history source guard required');
        }
        owned.add(owner);
        if (closed || !same(desired,spec)) continue;
        if (!owner.isSourceCurrent()) throw Error('Prepared solar history source is stale');
        active=owner;activeSpec=spec;error=null;phase='ready';return;
      } catch (reason) {
        report(reason,attempted);
        // Failed/newly stale preparations still own resources; never publish them.
        active=null;activeSpec=null;
        return;
      }
    }
  }
  function start() {
    if (closed || job) return;
    job=Promise.resolve().then(run).finally(()=>{job=null;});
    job.catch(()=>{});
  }
  return Object.freeze({
    update({eligible,width,height,sourceKey,sunDirection}={}) {
      if (closed) throw Error('Solar history session closed');
      if (typeof eligible!=='boolean') throw TypeError('Boolean solar eligibility required');
      if (eligible && (![width,height].every(v=>Number.isInteger(v)&&v>0&&v<=4096)
        ||typeof sourceKey!=='string'||!sourceKey.length))
        throw TypeError('Bounded dimensions and nonempty source key required');
      const sunReady=stableSun(sunDirection);
      const next=eligible&&sunReady&&rhi.getCoreCompilationStatus()?.state==='ready'
        ?Object.freeze({width,height,sourceKey}):null;
      desired=next;
      if (active && (!same(activeSpec,next)||!active.isSourceCurrent())) {active=null;activeSpec=null;}
      if(active&&same(activeSpec,next)){phase='ready';return;}
      if(!job&&!next&&!owned.size){phase='idle';return;}
      if(!job&&next&&same(next,failedSpec)){phase='failed';return;}
      start();
    },
    viewOptions(primaryOptions={}) {
      if (!primaryOptions || typeof primaryOptions!=='object'||Array.isArray(primaryOptions)
        ||Object.hasOwn(primaryOptions,'atmosphereSolarHistory'))
        throw TypeError('Unowned primary options required');
      if (closed||!active||!same(activeSpec,desired)||!active.isSourceCurrent()) return {...primaryOptions};
      return {...primaryOptions,atmosphereSolarHistory:{owner:active,fingerprint:key.slice()}};
    },
    status() {return Object.freeze({state:closed?'closed':phase,eligible:desired!==null,
      ready:!closed&&!!active&&same(activeSpec,desired)&&active.isSourceCurrent(),
      pending:job!==null,error,sourceKey:desired?.sourceKey??null,sunStableFrames:observedSun?sunStableFrames:null});},
    close() {
      if (closing) return closing;
      closed=true;desired=null;active=null;activeSpec=null;
      closing=(async()=>{
        if(job)await job;
        const failures=[];
        for(const owner of owned)try{await release(owner);}catch(reason){failures.push(reason);}
        if(failures.length)throw new AggregateError(failures,'Solar history session retirement failed');
      })();
      closing.catch(()=>{});return closing;
    },
  });
}

/** Accepted source + exact render views -> one existing worker -> idle RHI
 * install. No universal geometry publication, extra worker or per-frame retry. */
export function createPrimaryPlanetViewScheduler({owner,rhi}={}) {
  if (!owner || !rhi) throw TypeError('Primary planet scheduler ports');
  let current = null, attempt = null, installed = null, job = null, error = null, failed = false, closed = false;
  return Object.freeze({
    update({source,radius,views}) {
      if (closed) throw Error('Primary planet scheduler closed');
      const token = rhi.getPrimaryPlanetSourceToken();
      if (!token) throw Error('Primary planet RHI source unavailable');
      if (!current || current.source !== source || current.token !== token || current.radius !== radius) {
        current = {source,token,radius,workerSource:{relief:source.relief}};
        attempt = installed = error = null;
        failed = false;
      }
      owner.request({source:current.workerSource,radius});
      owner.requestPlan({source:current.workerSource,radius,views,cells:16,maxLeaves:512,pixelError:.75,primaryGeometry:true});
      const plan = owner.getPlan();
      if (!plan || plan === attempt || job) return false;
      const demand = current;
      attempt = plan; error = null; failed = false;
      // install may wait for GPU retirement. The render loop never awaits it.
      job = Promise.resolve().then(() => {
        if (closed || demand !== current || owner.getPlan() !== plan) return false;
        return rhi.installPrimaryPlanetCover(plan,{token:demand.token});
      }).then(result => {
        if (!closed && demand === current && owner.getPlan() === plan && result === true) installed = plan;
      }).catch(failure => {
        if (!closed && demand === current && owner.getPlan() === plan) { error = failure; failed = true; }
      }).finally(() => { job = null; });
      return true;
    },
    retry() { if (closed || job) return false; const wasFailed=failed; attempt = null; error = null; failed = false; return owner.retryPlan()||wasFailed; },
    status() { return Object.freeze({state:closed?'closed':failed?'error':job?'installing':installed===owner.getPlan()&&installed?'installed':owner.getPlanStatus().state,
      generation:installed?.generation??null,error:error??owner.getPlanStatus().error}); },
    dispose() { closed = true; current = attempt = installed = null; return job ?? Promise.resolve(); },
  });
}

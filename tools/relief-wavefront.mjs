/** Host reference scheduler, OFF: bounds evaluate the complete relief field.
 * A positive lower bound proves clearance; everything else subdivides or stays
 * unknown. This deliberately does not infer a surface hit from sampled values.
 */
export function createReliefWavefront(rays, {epoch, maxQueries = 128, maxDepth = 32, minSpan = 0.25} = {}) {
  if (!Number.isSafeInteger(epoch) || epoch < 0 || !Number.isSafeInteger(maxQueries) || maxQueries < 1 ||
      !Number.isSafeInteger(maxDepth) || maxDepth < 0 || !Number.isFinite(minSpan) || minSpan <= 0) throw new Error('Invalid wavefront policy');
  if (!Array.isArray(rays) || !rays.length) throw new Error('Missing rays');
  const states = rays.map((r, ray) => {
    if (!Number.isFinite(r.lo) || !Number.isFinite(r.hi) || r.lo >= r.hi) throw new Error('Invalid ray interval');
    return {ray, lo:r.lo, hi:r.hi, queries:0, leaves:[]};
  });
  let nextId = 0, pending = states.map(r => ({id:nextId++, ray:r.ray, lo:r.lo, hi:r.hi, depth:0})), active = null, cancelled = false;
  const leaf = (q, status) => states[q.ray].leaves.push({...q, status});
  return {
    take(limit) {
      if (cancelled) throw new Error('Cancelled wavefront');
      if (active) throw new Error('Batch still pending');
      if (!Number.isSafeInteger(limit) || limit < 1) throw new Error('Invalid batch capacity');
      const batch = [];
      while (pending.length && batch.length < limit) {
        const q = pending.shift(), s = states[q.ray];
        if (s.queries >= maxQueries) { leaf(q, 'unknown'); continue; }
        s.queries++; batch.push(Object.freeze({...q, epoch}));
      }
      active = batch.length ? Object.freeze(batch) : null;
      return active ?? Object.freeze([]);
    },
    complete(ticket, results) {
      if (cancelled || !active || ticket !== active) throw new Error('Stale batch');
      // Validate the entire transaction before consuming any result.
      if (!Array.isArray(results) || results.length !== active.length || results.some((r,i) =>
        !r || r.epoch !== epoch || r.id !== active[i].id || !['known','unknown'].includes(r.status) ||
        (r.status === 'known' && (!Number.isFinite(r.lo) || !Number.isFinite(r.hi) || r.lo > r.hi)))) throw new Error('Invalid batch results');
      for (let i = 0; i < active.length; i++) {
        const q = active[i], r = results[i];
        if (r.status === 'known' && r.lo > 0) { leaf(q, 'clear'); continue; }
        const mid = q.lo + (q.hi - q.lo) / 2;
        if (q.depth >= maxDepth || q.hi-q.lo <= minSpan || mid <= q.lo || mid >= q.hi) { leaf(q, 'unknown'); continue; }
        pending.push({id:nextId++, ray:q.ray, lo:q.lo, hi:mid, depth:q.depth+1}, {id:nextId++, ray:q.ray, lo:mid, hi:q.hi, depth:q.depth+1});
      }
      active = null;
    },
    cancel() { cancelled = true; active = null; pending = []; },
    snapshot() {
      return states.map(s => ({...s, leaves:s.leaves.map(l=>({...l})), status:cancelled ? 'cancelled' :
        (active?.some(q=>q.ray===s.ray) || pending.some(q=>q.ray===s.ray)) ? 'pending' :
        s.leaves.every(l=>l.status==='clear') ? 'clear' : 'unknown'}));
    }
  };
}

// Loading and compilation may finish anywhere; only publish() may change the GPU.
export function createInitialReliefPublication({ prepare, onPublished, onError }) {
  let payload = null, transaction = null, state = 'empty', closed = false;
  const jobs = new Set(), cleanupErrors = [];
  const track = promise => {
    const job = Promise.resolve(promise).catch(error => cleanupErrors.push(error));
    jobs.add(job); job.finally(() => jobs.delete(job));
  };
  const release = value => {
    try { track(value?.dispose()); } catch (error) { cleanupErrors.push(error); }
  };
  const fail = error => { state = 'error'; if (!closed) onError(error); };
  const accept = value => {
    if (closed) { release(value); return; }
    if (typeof value?.commit !== 'function' || typeof value?.dispose !== 'function') {
      release(value); fail(new TypeError('Initial relief transaction')); return;
    }
    transaction = value; state = 'prepared';
  };
  return Object.freeze({
    stage(value) {
      if (closed) return false;
      if (state !== 'empty') throw Error('Initial relief already staged');
      payload = value; state = 'queued'; return true;
    },
    publish() {
      if (closed || !['queued', 'prepared'].includes(state)) return false;
      if (state === 'queued') {
        state = 'preparing';
        try {
          const result = prepare(payload.packet, { source: payload });
          if (result && typeof result.then === 'function') {
            track(Promise.resolve(result).then(accept, error => { if (!closed) fail(error); }));
            return false;
          }
          accept(result);
        } catch (error) { fail(error); return false; }
      }
      if (closed || state !== 'prepared') return false;
      const value = transaction;
      try {
        if (value.isReady) {
          const ready = value.isReady();
          if (typeof ready !== 'boolean') throw TypeError('Initial relief readiness');
          if (closed || transaction !== value) return false;
          if (!ready) return false;
        }
        value.commit(); state = 'published';
      } catch (error) {
        try { value.rollback?.(); }
        catch (rollback) { error = new AggregateError([error, rollback], 'Initial relief rollback'); }
        transaction = null; release(value); fail(error); return false;
      }
      transaction = null; release(value);
      // Notification is not part of the GPU transaction and must not roll it back.
      try { onPublished(payload); } catch (error) { onError(error); }
      payload = null; return true;
    },
    status() { return closed ? 'closed' : state; },
    dispose() {
      if (closed) return;
      closed = true; payload = null;
      release(transaction); transaction = null;
    },
    async whenIdle() {
      while (jobs.size) await Promise.all([...jobs]);
      if (cleanupErrors.length) throw new AggregateError(cleanupErrors, 'Initial relief cleanup');
    },
  });
}

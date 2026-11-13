/** OFF submission bridge. The caller owns the global retirement fence and owners. */
export function createSolarHistorySubmission(device) {
  if (typeof device?.pushErrorScope !== 'function' || typeof device?.popErrorScope !== 'function')
    throw TypeError('Validation-scope device required');
  let pending = null, waiting = null, failure = null, failed = false;
  let committed = 0, reused = 0, resets = 0, discardedFrames = 0;
  const observe = promise => { promise.catch(() => {}); return promise; };
  const match = encoder => {
    if (!pending || pending.encoder !== encoder) throw Error('Solar submission encoder mismatch');
    return pending;
  };
  const pop = () => {
    try { return observe(Promise.resolve(device.popErrorScope())); }
    catch (error) { return observe(Promise.reject(error)); }
  };
  const track = promise => {
    waiting = observe(Promise.resolve(promise).catch(error => {
      failed = true; failure = error; throw error;
    }).finally(() => { waiting = null; }));
    return waiting;
  };
  const encode = (owner, encoder, options) => {
    const frame = match(encoder);
    if (frame.owner !== owner) throw Error('Solar encode owner mismatch');
    if (frame.encoded) throw Error('Solar owner already encoded');
    frame.encoded = true;
    const token=owner.encode(encoder, options);
    frame.reuse=token?.reuse===true;frame.reset=token?.reset===true;
    return token;
  };
  return Object.freeze({
    encode,
    begin(owner, encoder) {
      if (failed) throw Error('Solar submission failed', {cause: failure});
      if (pending || waiting) throw Error('Finish prior solar submission');
      if (!encoder || !['encode', 'afterSubmit', 'discard'].every(k => typeof owner?.[k] === 'function'))
        throw TypeError('Solar owner and encoder required');
      device.pushErrorScope('validation');
      const frame = {owner, encoder, encoded: false}; pending = frame;
      return {...owner, encode(actualEncoder, options) {
        if (pending !== frame || actualEncoder !== encoder) throw Error('Solar encode encoder mismatch');
        return encode(owner, actualEncoder, options);
      }};
    },
    submitted(encoder) {
      const frame = match(encoder);
      // Keep the scope pending so the caller can discard a frame that never encoded.
      if (!frame.encoded) throw Error('Solar submission requires encoded work');
      pending = null;
      const validation = pop();
      let completion;
      try { completion = frame.owner.afterSubmit(encoder, validation); }
      catch (error) { completion = Promise.reject(error); }
      // Also settle the raw scope if an owner throws before consuming it.
      return track(Promise.allSettled([Promise.resolve(completion), validation]).then(results => {
        const errors = results.filter(r => r.status === 'rejected').map(r => r.reason);
        if (results[1].status === 'fulfilled' && results[1].value != null) errors.push(results[1].value);
        const unique = [...new Set(errors)];
        if (unique.length) throw unique.length === 1 ? unique[0] : new AggregateError(unique, 'Solar submission failed');
        committed++;if(frame.reuse)reused++;if(frame.reset)resets++;
        return results[0].value;
      }));
    },
    discard(encoder) {
      if (!pending) return false;
      const frame = match(encoder); pending = null;
      const validation = pop();
      let discarded;
      try { if (frame.encoded) discarded = frame.owner.discard(encoder); }
      catch (error) { discarded = Promise.reject(error); }
      return track(Promise.allSettled([Promise.resolve(discarded), validation]).then(results => {
        const errors = results.filter(r => r.status === 'rejected').map(r => r.reason);
        if (results[1].status === 'fulfilled' && results[1].value != null) errors.push(results[1].value);
        if (errors.length) throw errors.length === 1 ? errors[0] : new AggregateError(errors, 'Solar discard failed');
        discardedFrames++;
        return true;
      }));
    },
    async drain() {
      if (pending) throw Error('Submit or discard pending solar work before drain');
      // Settlement only: caller must first establish its own successful global fence.
      if (waiting) await waiting.catch(() => {});
    },
    status() { return Object.freeze({pending: pending !== null, waiting: waiting !== null, failed}); },
    counters() { return Object.freeze({committed,reused,resets,discarded:discardedFrames}); },
  });
}

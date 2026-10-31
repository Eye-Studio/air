/** Cancellation owns demand lifetime, not the underlying shared compiler job.
 * A successful/failed wait does not release the lease. Dispose or abort does.
 * Optional signal must implement the AbortSignal event API; onRelease is a
 * synchronous callback. Pre-aborted construction throws without registration.
 */
export function createReliefPreparationLease(signal, onRelease) {
  if (typeof onRelease !== 'function') throw TypeError('Relief lease release callback required');
  if (signal !== undefined && (!signal || typeof signal !== 'object'
      || typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function'
      || typeof signal.removeEventListener !== 'function')) {
    throw TypeError('Relief lease AbortSignal required');
  }
  if (signal?.aborted) throw signal.reason;
  let closed = false, failure;
  const waiters = new Set();
  const onAbort = () => release(signal.reason);
  function release(reason) {
    if (closed) return;
    closed = true; failure = reason;
    signal?.removeEventListener('abort', onAbort);
    // Settle and detach every waiter before external release code can throw or
    // reenter. One lifetime signal listener replaces per-wait signal listeners.
    for (const cancel of [...waiters]) cancel(reason);
    onRelease();
  }
  function check() {
    if (closed) throw failure;
  }
  function wait(promise) {
    // Always attach both handlers, even when already closed: a late shared job
    // rejection must stay observed after its particular demand lease expires.
    const observed = Promise.resolve(promise);
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true; waiters.delete(cancel); callback(value);
      };
      const cancel = reason => finish(reject, reason);
      observed.then(value => closed ? cancel(failure) : finish(resolve, value),
        error => finish(reject, error));
      if (closed) cancel(failure);
      else waiters.add(cancel);
    });
  }
  signal?.addEventListener('abort', onAbort, { once: true });
  return Object.freeze({ check, wait, dispose() { release(Error('Relief preparation lease closed')); } });
}

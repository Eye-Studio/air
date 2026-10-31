/** Canonical core publication is frame-boundary owned, never compiler-callback owned. */
export function createProgressiveCore({ prepare, signal }) {
  if (typeof prepare !== 'function') throw TypeError('Core preparation callback required');
  let state = 'preview', failure = null, hasFailure = false, closed = false, started = false;
  let job = null, resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  // The first frame may not yet have requested compilation; observe failures
  // immediately even when no reflection consumer has awaited readiness.
  ready.catch(() => {});
  function stop() {
    if (closed) return;
    closed = true; state = 'closed';
    rejectReady(new Error('Progressive core disposed'));
    signal?.removeEventListener('abort', stop);
  }
  function start() {
    if (closed) return ready;
    if (started) return ready;
    started = true; state = 'compiling';
    job = Promise.resolve().then(() => {
      if (closed) throw Error('Progressive core disposed');
      signal?.throwIfAborted();
      return prepare();
    }).then(() => {
      if (closed) return;
      signal?.throwIfAborted();
      state = 'prepared'; resolveReady();
    }).catch(error => {
      if (closed) return;
      failure = error; hasFailure = true; state = 'error'; rejectReady(error);
    });
    return ready;
  }
  function beginFrame() {
    if (closed || state !== 'prepared') return false;
    state = 'ready'; return true;
  }
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  return Object.freeze({ start, beginFrame, stop, whenPrepared: () => ready,
    whenIdle: () => job ?? Promise.resolve(),
    getStatus: () => Object.freeze({ state, error: hasFailure ? String(failure?.message ?? failure) : null }),
    isReady: () => state === 'ready' });
}

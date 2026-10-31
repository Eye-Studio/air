/** Opt-in preparation/publication lifecycle only; no GPU or coverage policy.
 * publish(bool) must be synchronous and leave its prior selection intact on
 * throw. An optional false return means the target was already selected.
 */
export function createAdaptiveAerial({ enabled = false, prepare, publish, isClosed = () => false } = {}) {
  if (typeof enabled !== 'boolean' || typeof prepare !== 'function' || typeof publish !== 'function'
      || typeof isClosed !== 'function') throw TypeError('Adaptive aerial lifecycle dependencies required');
  let requested = enabled, prepared = false, active = false, eligible = false;
  let closed = false, pending = null, closeJob = null, hasFailure = false, failure;
  const open = () => !closed && !isClosed();
  function latch(error) { hasFailure = true; failure = error; }
  function start() {
    if (!open() || !requested || !eligible || prepared || hasFailure || pending) return pending;
    let started = false;
    const job = Promise.resolve().then(() => {
      if (!open() || !requested || !eligible) return;
      started = true;
      return prepare();
    }).then(() => {
      if (started && open()) prepared = true;
    }).catch(error => {
      if (open()) latch(error);
      throw error;
    }).finally(() => { if (pending === job) pending = null; });
    pending = job;
    job.catch(() => {}); // Failure remains observable without requiring a frame-loop await.
    return job;
  }
  function observeEligibleView(value) {
    if (typeof value !== 'boolean') throw TypeError('Adaptive aerial eligibility must be boolean');
    if (!open()) return null;
    eligible = value;
    return start();
  }
  function setRequested(value) {
    if (typeof value !== 'boolean') throw TypeError('Adaptive aerial request must be boolean');
    if (!open()) throw Error('Adaptive aerial closed');
    const changed = requested !== value; requested = value;
    return changed; // No compiler work here; the next eligible view owns admission.
  }
  function needsRealFrame() {
    return open() && !hasFailure && (requested && prepared) !== active;
  }
  function beginFrame(real) {
    if (typeof real !== 'boolean') throw TypeError('Adaptive aerial real-frame status must be boolean');
    if (!real || !needsRealFrame()) return false;
    const target = requested && prepared;
    try {
      const changed = publish(target);
      if (changed && typeof changed.then === 'function') {
        Promise.resolve(changed).catch(() => {});
        throw TypeError('Adaptive aerial publication must be synchronous');
      }
      active = target;
      return changed !== false;
    } catch (error) {
      latch(error); // Do not invent an active state or disable a previous valid selection.
      return false;
    }
  }
  function retry() {
    if (!open()) return Promise.reject(Error('Adaptive aerial closed'));
    if (!hasFailure) return Promise.reject(Error('Adaptive aerial retry requires failure'));
    hasFailure = false; failure = undefined;
    return start() ?? Promise.resolve();
  }
  function close() {
    if (closeJob) return closeJob;
    closed = true;
    closeJob = Promise.allSettled(pending ? [pending] : []).then(() => undefined);
    return closeJob;
  }
  function getStatus() {
    const state = !open() ? 'closed' : hasFailure ? 'error' : pending ? 'preparing'
      : active ? 'active' : !requested ? 'unrequested' : prepared ? 'prepared' : 'waiting';
    return Object.freeze({ requested, state, prepared, active,
      error: hasFailure ? String(failure?.message ?? failure) : null });
  }
  return Object.freeze({ observeEligibleView, beginFrame, setRequested, needsRealFrame, retry, getStatus, close });
}

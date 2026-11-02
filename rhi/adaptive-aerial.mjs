/** Opt-in preparation/publication lifecycle only; no GPU or coverage policy.
 * publish(bool) must be synchronous and leave its prior selection intact on
 * throw. An optional false return means the target was already selected.
 */
export function createAdaptiveAerial({ enabled = false, prepare, publish, isClosed = () => false } = {}) {
  if (typeof enabled !== 'boolean' || typeof prepare !== 'function' || typeof publish !== 'function'
      || typeof isClosed !== 'function') throw TypeError('Adaptive aerial lifecycle dependencies required');
  let requested = enabled, preparedKey = null, activeKey = null, active = false, eligible = false;
  let sourceKey = 'default', sourceToken = {};
  let closed = false, pending = null, closeJob = null, hasFailure = false, failure;
  const open = () => !closed && !isClosed();
  function latch(error) { hasFailure = true; failure = error; }
  function start() {
    if (!open() || !requested || !eligible || preparedKey === sourceKey || hasFailure || pending) return pending;
    const key = sourceKey, token = sourceToken;
    let started = false;
    const job = Promise.resolve().then(() => {
      if (!open() || !requested || !eligible || token !== sourceToken) return;
      started = true;
      return prepare(key);
    }).then(() => {
      if (started && open() && token === sourceToken) preparedKey = key;
    }).catch(error => {
      if (open() && token === sourceToken) latch(error);
      throw error;
    }).finally(() => { if (pending === job) pending = null; });
    pending = job;
    job.catch(() => {}); // Failure remains observable without requiring a frame-loop await.
    return job;
  }
  function observeEligibleView(value, key = 'default') {
    if (typeof value !== 'boolean') throw TypeError('Adaptive aerial eligibility must be boolean');
    if (typeof key !== 'string' || !key.trim().length || key.length > 256) {
      throw TypeError('Adaptive aerial source key must be a nonempty string of at most 256 characters');
    }
    if (!open()) return null;
    if (key !== sourceKey) {
      sourceKey = key; sourceToken = {};
      hasFailure = false; failure = undefined;
    }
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
    return open() && !hasFailure && (requested
      ? preparedKey === sourceKey && (!active || activeKey !== sourceKey) : active);
  }
  function beginFrame(real) {
    if (typeof real !== 'boolean') throw TypeError('Adaptive aerial real-frame status must be boolean');
    if (!real || !needsRealFrame()) return false;
    const target = requested && preparedKey === sourceKey;
    try {
      const changed = publish(target);
      if (changed && typeof changed.then === 'function') {
        Promise.resolve(changed).catch(() => {});
        throw TypeError('Adaptive aerial publication must be synchronous');
      }
      active = target;
      activeKey = target ? sourceKey : null;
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
    const prepared = preparedKey === sourceKey;
    const state = !open() ? 'closed' : hasFailure ? 'error' : pending ? 'preparing'
      : active ? 'active' : !requested ? 'unrequested' : prepared ? 'prepared' : 'waiting';
    return Object.freeze({ requested, state, prepared, active,
      error: hasFailure ? String(failure?.message ?? failure) : null });
  }
  return Object.freeze({ observeEligibleView, beginFrame, setRequested, needsRealFrame, retry, getStatus, close });
}

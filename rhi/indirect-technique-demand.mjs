/**
 * CPU-only policy; the host owns capability checks, preparation and GPU lifetime.
 * prepare() must drain its work on rejection. setDemand() and publish() are
 * synchronous real-frame hooks; runtime status is authoritative, even on failure.
 * Failures are terminal for this controller. close() resolves after its one job.
 */
export function createIndirectTechniqueDemand({
  prepare, setDemand, publish, getRuntimeStatus, isClosed = () => false,
}) {
  for (const callback of [prepare, setDemand, publish, getRuntimeStatus, isClosed]) {
    if (typeof callback !== 'function') throw new TypeError('Demand callbacks must be functions');
  }
  let requested = false;
  let eligible = false;
  let started = false;
  let preparationComplete = false;
  let pending = null;
  let error = null;
  let failed = false;
  let closed = false;
  let boundaryDue = false;
  let closing = null;
  let boundaryRuntime = null;
  const stopped = () => closed || Boolean(isClosed());
  const fail = reason => { failed = true; error = reason; boundaryDue = false; };
  const runtime = () => getRuntimeStatus() ?? {};
  const route = status => [status.prepared === true, status.published === true, status.ready === true];

  function getStatus() {
    const status = runtime();
    const isStopped = stopped();
    const active = status.ready === true;
    const prepared = status.prepared === true;
    const state = isStopped ? 'closed' : failed ? 'error' : pending ? 'preparing'
      : active ? 'active' : !requested ? 'unrequested' : prepared ? 'prepared' : 'waiting';
    return Object.freeze({
      state, active, requested, eligible, preparing: pending !== null, preparationComplete,
      prepared,
      published: status.published === true,
      ready: active,
      failed, error: failed ? (error instanceof Error ? error.message : String(error)) : null,
      failureReason: error, closed: isStopped,
    });
  }

  function beginFrame({ real, requested: nextRequested, eligible: nextEligible }) {
    if (typeof nextRequested !== 'boolean') throw new TypeError('requested must be boolean');
    if (typeof real !== 'boolean' || typeof nextEligible !== 'boolean') {
      throw new TypeError('real and eligible must be boolean');
    }
    if (stopped()) return false;
    if (requested !== nextRequested || eligible !== nextEligible) boundaryDue = true;
    requested = nextRequested;
    eligible = nextEligible;
    if (!real || failed) return false;
    boundaryDue = false;

    if (requested && eligible && !started) {
      started = true;
      // Invoke on this real frame, not in a deferred callback on a menu frame.
      try {
        pending = Promise.resolve(prepare()).then(() => {
          preparationComplete = true;
          if (!stopped() && !failed && requested && eligible) boundaryDue = true;
        }, fail).catch(fail).finally(() => { pending = null; });
      } catch (reason) {
        fail(reason);
      }
    }
    if (failed || stopped()) return false;
    try {
      setDemand(requested && eligible && preparationComplete && runtime().prepared === true);
      // The host return value, not demand intent, is the route-change signal.
      const changed = publish();
      if (typeof changed !== 'boolean') throw new TypeError('publish must synchronously return boolean');
      boundaryRuntime = route(runtime());
      return changed;
    } catch (reason) {
      fail(reason);
      return false;
    }
  }

  function needsRealFrame() {
    if (stopped() || failed) return false;
    // Observe runtime bank/readiness transitions without compiling or publishing.
    // Consume each observation only at a real boundary, avoiding mismatch loops.
    const current = route(runtime());
    const runtimeChanged = boundaryRuntime !== null
      && current.some((value, index) => value !== boundaryRuntime[index]
        && (index !== 0 || requested && eligible));
    return boundaryDue || runtimeChanged || (!pending && requested && eligible && !started);
  }

  function close() {
    if (!closing) {
      closed = true;
      boundaryDue = false;
      // Drain the original job; closing never starts, cancels or retries GPU work.
      closing = pending ?? Promise.resolve();
    }
    return closing;
  }

  return Object.freeze({ beginFrame, getStatus, needsRealFrame, close });
}

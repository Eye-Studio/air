import { fineReliefPlan } from './fine-relief.mjs';

const defaultKeyOf = plan => plan ? `${plan.x}/${plan.y}` : 'overview';

/** Stages source generations; the host supplies IO, mesh and GPU adapters.
 * prepareGpu(packet, {signal}) may return a transaction or Promise<transaction>.
 * It must not publish. Async results commit only from a later publish() call;
 * physics/activation preparation uses that call's live poses and arguments.
 * Optional transaction.isReady() may request catch-up but must not commit.
 * whenIdle() drains GPU preparation/retirement, not source acquisition.
 */
export function createReliefResidency({ initial, load, build, disposeLoader, retryLoader,
  planInterest = fineReliefPlan, keyOf = defaultKeyOf, initialKey } = {}) {
  if (typeof planInterest !== 'function' || typeof keyOf !== 'function') throw TypeError('Relief interest planner');
  let current = initial, ready = null, loading = null, pending = null;
  let generation = 0, disposed = false, error = null, failedKey = null;
  let currentKey = initialKey ?? keyOf(initial.payload.relief.detail), previousPlan = null;
  let desiredKey = currentKey, preparing = null;
  const preparationJobs = new Set(), cleanupFailures = [];
  const isCurrent = job => !disposed && ready === job.candidate && current === job.previous
    && generation === job.candidate.generation && desiredKey === job.candidate.key;
  function track(promise) {
    const task = Promise.resolve(promise).catch(failure => { cleanupFailures.push(failure); })
      .finally(() => preparationJobs.delete(task));
    preparationJobs.add(task);
  }
  function release(job) {
    const transaction = job.transaction; job.transaction = null;
    return transaction?.dispose?.();
  }
  function retirePreparation() {
    const job = preparing; preparing = null;
    if (!job) return;
    job.controller.abort();
    try {
      const cleanup = release(job);
      if (cleanup && typeof cleanup.then === 'function') track(cleanup);
    } catch (failure) { cleanupFailures.push(failure); }
  }
  function discardReady() {
    retirePreparation();
    const candidate = ready; ready = null; candidate?.stream.dispose();
  }
  function preparationFailed(job, failure) {
    if (isCurrent(job)) {
      error = String(failure?.message || failure); failedKey = job.candidate.key;
      discardReady();
    } else if (preparing === job) retirePreparation();
  }
  function start() {
    if (disposed || loading || !pending) return;
    const job = pending; pending = null; loading = job;
    Promise.resolve().then(async () => {
      let candidate = null;
      try {
        const relief = await load({ ...job.geo, signal: job.controller.signal });
        job.controller.signal.throwIfAborted();
        candidate = await build(relief, { ...job.geo, signal: job.controller.signal });
        if (disposed || job.generation !== generation || job.controller.signal.aborted) {
          candidate.stream.dispose(); return;
        }
        ready = { ...candidate, key: job.key, generation: job.generation };
        error = null;
      } catch (failure) {
        candidate?.stream.dispose();
        if (!disposed && job.generation === generation && !job.controller.signal.aborted) {
          error = String(failure?.message || failure); failedKey = job.key;
        }
      } finally {
        if (loading === job) loading = null;
        start();
      }
    });
  }
  return Object.freeze({
    request({ lat, lon }) {
      if (disposed) throw Error('Relief residency disposed');
      const interest = planInterest(lat, lon, previousPlan);
      const key = keyOf(interest); previousPlan = interest; desiredKey = key;
      if (key === currentKey) {
        if (loading || pending || ready || preparing) {
          generation++; loading?.controller.abort(); pending = null; discardReady();
        }
        error = null; failedKey = null;
        return 'resident';
      }
      if (failedKey === key) return 'failed';
      if (ready?.key === key) return 'ready';
      if (pending?.key === key || loading?.key === key && !loading.controller.signal.aborted) return 'loading';
      generation++; loading?.controller.abort(); discardReady();
      failedKey = null; error = null;
      pending = { key, geo: { lat, lon, interest }, generation, controller: new AbortController() };
      start();
      return 'loading';
    },
    publish({ physicsArgs, requiredPoints, renderOrigin, adapter, prepareGpu,
      validatePatch, onPublish, prepareActivation }) {
      if (disposed || !ready) return false;
      const candidate = ready;
      if (candidate.generation !== generation || candidate.key !== desiredKey) { discardReady(); return false; }
      if (failedKey === candidate.key) return false;
      const anchor = adapter.getAnchor?.(), player = physicsArgs.player;
      if (anchor && player && Number.isFinite(adapter.rebaseLimit)
        && Math.hypot(player.pos.x - anchor.x, player.pos.y - anchor.y,
          player.pos.z - anchor.z) > adapter.rebaseLimit) return false;
      // A load can finish after the actors left its mesh. Rebuild at the new
      // position instead of switching only the visible planetary surface.
      if (requiredPoints.some(point => !candidate.patch.queryWorld(point))) {
        discardReady(); error = 'Relief candidate no longer covers live actors';
        return false;
      }
      if (preparing?.stage === 'preparing') return false;
      const previous = { ...current, patch: physicsArgs.terrainPatch };
      // Missing migration callback is host preflight, not a transactional failure:
      // keep ready, skip GPU allocate, and publish once the host supplies it.
      const firstPoint = !previous.payload.relief.pointField && candidate.payload.relief.pointField;
      if (firstPoint && typeof prepareActivation !== 'function') return false;
      const job = preparing ?? { candidate, previous: current,
        controller: new AbortController(), transaction: null, stage: 'preparing' };
      let gpu = null, physics = null, committed = false;
      try {
        validatePatch(candidate.patch, renderOrigin);
        if (preparing?.stage === 'prepared') {
          gpu = job.transaction; job.transaction = null; preparing = null;
        } else {
          preparing = job;
          gpu = prepareGpu(candidate.payload.packet, { signal: job.controller.signal });
          if (gpu && typeof gpu.then === 'function') {
            track(Promise.resolve(gpu).then(transaction => {
              job.transaction = transaction;
              if (preparing !== job || !isCurrent(job)) return release(job);
              if (typeof transaction?.commit !== 'function') {
                preparationFailed(job, new TypeError('Relief GPU preparation transaction')); return;
              }
              job.stage = 'prepared';
            }, failure => preparationFailed(job, failure)));
            gpu = null;
            return false;
          }
          if (preparing === job) preparing = null;
        }
        if (!isCurrent(job) || job.controller.signal.aborted) return false;
        if (gpu?.isReady) {
          const readyToCommit = gpu.isReady();
          if (typeof readyToCommit !== 'boolean') throw TypeError('Relief GPU readiness must be boolean');
          if (!isCurrent(job) || job.controller.signal.aborted) return false;
          if (!readyToCommit) {
            job.transaction = gpu; job.stage = 'prepared'; preparing = job; gpu = null;
            return false;
          }
        }
        // Never capture a physics world / activation from an earlier frame:
        // the current invocation alone prepares and commits these transactions.
        physics = firstPoint ? prepareActivation(candidate, previous)
          : adapter.prepareTerrainPatch({ ...physicsArgs, terrainPatch: candidate.patch });
        physics.commit();
        gpu.commit();
        onPublish(candidate);
        committed = true;
      } catch (failure) {
        if (preparing === job) preparing = null;
        // Both transaction adapters retain the previous generation until dispose.
        const failures = [failure];
        for (const restore of [() => gpu?.rollback(), () => physics?.rollback(),
          () => onPublish(previous)]) {
          try { restore(); } catch (restoreFailure) { failures.push(restoreFailure); }
        }
        error = String(failure?.message || failure);
        // Latch sync and async transactional failures: a successful rollback keeps
        // the ready candidate; without failedKey the host would republish every frame.
        failedKey = candidate.key;
        if (failures.length > 1) throw new AggregateError(failures, 'Relief publication rollback failed');
      } finally {
        try { physics?.dispose(); }
        finally {
          const cleanup = gpu?.dispose();
          if (cleanup && typeof cleanup.then === 'function') track(cleanup);
        }
      }
      if (!committed) return false;
      current = candidate; currentKey = candidate.key; ready = null; error = null;
      previous.stream.dispose();
      return true;
    },
    retry() {
      if (disposed) throw Error('Relief residency disposed');
      retryLoader?.(); failedKey = null; error = null;
    },
    stats() { return { currentKey, desiredKey, loadingKey: loading?.key ?? null,
      readyKey: ready?.key ?? null, generation, error, disposed,
      preparingKey: preparing?.stage === 'preparing' ? preparing.candidate.key : null,
      preparedKey: preparing?.stage === 'prepared' ? preparing.candidate.key : null,
      preparationStage: preparing?.stage ?? 'idle',
      cleanupError: cleanupFailures.length ? String(cleanupFailures[0]?.message || cleanupFailures[0]) : null }; },
    async whenIdle() {
      while (preparationJobs.size) await Promise.all([...preparationJobs]);
      if (cleanupFailures.length) throw new AggregateError(cleanupFailures, 'Relief GPU preparation cleanup failed');
    },
    dispose() {
      if (disposed) return;
      disposed = true; generation++; loading?.controller.abort(); pending = null;
      discardReady(); current.stream.dispose(); disposeLoader?.();
    },
  });
}

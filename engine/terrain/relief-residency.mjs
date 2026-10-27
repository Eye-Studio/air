import { fineReliefPlan } from './fine-relief.mjs';

const defaultKeyOf = plan => plan ? `${plan.x}/${plan.y}` : 'overview';

/** Stages source generations; the host supplies IO, mesh and GPU adapters. */
export function createReliefResidency({ initial, load, build, disposeLoader, retryLoader,
  planInterest = fineReliefPlan, keyOf = defaultKeyOf, initialKey } = {}) {
  if (typeof planInterest !== 'function' || typeof keyOf !== 'function') throw TypeError('Relief interest planner');
  let current = initial, ready = null, loading = null, pending = null;
  let generation = 0, disposed = false, error = null, failedKey = null;
  let currentKey = initialKey ?? keyOf(initial.payload.relief.detail), previousPlan = null;
  function discardReady() { ready?.stream.dispose(); ready = null; }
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
      const key = keyOf(interest); previousPlan = interest;
      if (key === currentKey) {
        if (loading || pending || ready) {
          generation++; loading?.controller.abort(); pending = null; discardReady();
        }
        error = null; failedKey = null;
        return 'resident';
      }
      if (ready?.key === key) return 'ready';
      if (pending?.key === key || loading?.key === key && !loading.controller.signal.aborted) return 'loading';
      if (failedKey === key) return 'failed';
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
      const previous = { ...current, patch: physicsArgs.terrainPatch };
      let gpu = null, physics = null, committed = false;
      try {
        validatePatch(candidate.patch, renderOrigin);
        gpu = prepareGpu(candidate.payload.packet);
        const firstPoint = !previous.payload.relief.pointField && candidate.payload.relief.pointField;
        if (firstPoint && typeof prepareActivation !== 'function') throw Error('First point relief requires live surface migration');
        physics = firstPoint ? prepareActivation(candidate, previous)
          : adapter.prepareTerrainPatch({ ...physicsArgs, terrainPatch: candidate.patch });
        physics.commit();
        gpu.commit();
        onPublish(candidate);
        committed = true;
      } catch (failure) {
        // Both transaction adapters retain the previous generation until dispose.
        const failures = [failure];
        for (const restore of [() => gpu?.rollback(), () => physics?.rollback(),
          () => onPublish(previous)]) {
          try { restore(); } catch (restoreFailure) { failures.push(restoreFailure); }
        }
        if (failures.length > 1) throw new AggregateError(failures, 'Relief publication rollback failed');
        error = String(failure?.message || failure);
      } finally {
        physics?.dispose(); gpu?.dispose();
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
    stats() { return { currentKey, loadingKey: loading?.key ?? null,
      readyKey: ready?.key ?? null, generation, error, disposed }; },
    dispose() {
      if (disposed) return;
      disposed = true; generation++; loading?.controller.abort(); pending = null;
      discardReady(); current.stream.dispose(); disposeLoader?.();
    },
  });
}

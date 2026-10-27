import { fineReliefPlan } from './fine-relief.mjs';
import { composeReliefInterests } from './relief-interests.mjs';

const keyOf = detail => detail ? `${detail.x}/${detail.y}` : null;

/** GPU-only camera interest. The host must install each new actor packet first. */
export function createReliefCameraResidency({ initial, radius, load, disposeLoader }) {
  let primary = initial, residentKey = null, desiredKey = null;
  let loading = null, pending = null, ready = null;
  let generation = 0, disposed = false, error = null, failedKey;
  function invalidate() {
    generation++; loading?.controller.abort(); pending = null; ready = null;
    error = null; failedKey = undefined;
  }
  function start() {
    if (disposed || loading || !pending) return;
    const job = pending; pending = null; loading = job;
    Promise.resolve().then(async () => {
      try {
        const field = await load(job.primary.overview, { ...job.geo, radius,
          signal: job.controller.signal });
        job.controller.signal.throwIfAborted();
        if (disposed || job.generation !== generation) return;
        const composed = composeReliefInterests(job.primary.overview,
          job.primary.relief, field, { radius });
        ready = { key: job.key, primary: job.primary, generation: job.generation,
          packet: composed.gpuPacket(radius) };
      } catch (failure) {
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
    request({ primary: next, lat, lon }) {
      if (disposed) throw Error('Camera relief residency disposed');
      if (next !== primary) {
        // Actor/Jolt publication has already installed this primary GPU packet.
        invalidate(); primary = next; residentKey = null; desiredKey = null;
      }
      const plan = fineReliefPlan(lat, lon);
      const key = primary.relief.detail && keyOf(plan) !== keyOf(primary.relief.detail)
        ? keyOf(plan) : null;
      desiredKey = key;
      if (key === residentKey) {
        if (pending || ready || loading && !loading.controller.signal.aborted) invalidate();
        return 'resident';
      }
      if (ready?.key === key) return 'ready';
      if (pending?.key === key || loading?.key === key && !loading.controller.signal.aborted) return 'loading';
      if (failedKey === key) return 'failed';
      invalidate();
      if (key === null) {
        ready = { key, primary, generation, packet: primary.packet };
        return 'ready';
      }
      pending = { key, primary, geo: { lat, lon }, generation, controller: new AbortController() };
      start(); return 'loading';
    },
    publish(prepareGpu) {
      if (disposed || !ready) return false;
      const candidate = ready;
      if (candidate.primary !== primary || candidate.generation !== generation
        || candidate.key !== desiredKey) { ready = null; return false; }
      let transaction;
      try {
        transaction = prepareGpu(candidate.packet);
        transaction.commit(); residentKey = candidate.key; ready = null; error = null;
        return true;
      } catch (failure) {
        try { transaction?.rollback(); }
        catch (rollback) { throw new AggregateError([failure, rollback], 'Camera relief rollback failed'); }
        error = String(failure?.message || failure);
        failedKey = candidate.key; ready = null;
        return false;
      } finally { transaction?.dispose(); }
    },
    retry() { error = null; failedKey = undefined; },
    stats() { return { residentKey, desiredKey, loadingKey: loading?.key ?? null,
      readyKey: ready?.key ?? null, generation, error, disposed }; },
    dispose() {
      if (disposed) return;
      disposed = true; invalidate(); disposeLoader?.();
    },
  });
}

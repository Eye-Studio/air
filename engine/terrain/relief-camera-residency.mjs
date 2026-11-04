import { fineReliefPlan } from './fine-relief.mjs';
import { composeReliefInterests } from './relief-interests.mjs';
import { pointReliefPlan } from './point-relief-demand.mjs';

const keyOf = detail => detail ? `${detail.x}/${detail.y}` : null;

/** GPU-only camera interest. The host must install each new actor packet first.
 * publish's prepareGpu(packet, {signal}) may return a transaction or a Promise.
 * Preparation MUST NOT publish; only a later publish() commits an async result.
 * Abort cancels stale preparation; ignored aborts still dispose late results.
 * Optional transaction.isReady() may initiate catch-up, but must not publish.
 * False retains the prepared transaction for a later publish() readiness check.
 * whenIdle() drains preparation/retirement, not source acquisition.
 * Optional synchronous packGpu(field, {radius}) packs newly acquired fields;
 * restoring the already-published primary always reuses its exact packet.
 */
export function createReliefCameraResidency({ initial, radius, load, disposeLoader, retryLoader,
  pointDetail = !!initial.relief.pointField, protectPrimary = true,
  packGpu = (field, options) => field.gpuPacket(options.radius) }) {
  if (typeof pointDetail !== 'boolean') throw TypeError('Camera point relief policy');
  if (typeof protectPrimary !== 'boolean') throw TypeError('Camera primary protection policy');
  if (typeof packGpu !== 'function') throw TypeError('Camera relief GPU packer required');
  let primary = initial, residentKey = null, desiredKey = null;
  let loading = null, pending = null, ready = null;
  let generation = 0, disposed = false, error = null, failedKey;
  let residentField = initial.relief, previousPoint = null;
  let viewSurface = Object.freeze({ relief: initial.relief, packet: initial.packet });
  let preparing = null;
  const preparationJobs = new Set(), cleanupFailures = [];
  const current = candidate => !disposed && ready === candidate && candidate.primary === primary
    && candidate.generation === generation && candidate.key === desiredKey;
  function track(promise) {
    const job = Promise.resolve(promise).catch(failure => { cleanupFailures.push(failure); })
      .finally(() => preparationJobs.delete(job));
    preparationJobs.add(job);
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
  function preparationFailed(job, failure) {
    if (current(job.candidate)) {
      error = String(failure?.message || failure); failedKey = job.candidate.key; ready = null;
    }
    if (preparing === job) preparing = null;
  }
  function invalidate() {
    generation++; loading?.controller.abort(); pending = null; ready = null;
    retirePreparation();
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
        const composed = protectPrimary ? composeReliefInterests(job.primary.overview,
          job.primary.relief, field, { radius }) : field;
        const packet = packGpu(composed, { radius });
        if (!(packet instanceof Float32Array)
          || typeof SharedArrayBuffer !== 'undefined' && packet.buffer instanceof SharedArrayBuffer) {
          throw TypeError('Camera relief GPU packer must return an unshared Float32Array');
        }
        ready = { key: job.key, primary: job.primary, generation: job.generation,
          field: composed, packet };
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
    request({ primary: next, lat, lon, distance = 0, metresPerPixel = null }) {
      if (disposed) throw Error('Camera relief residency disposed');
      if (next !== primary) {
        // Actor/Jolt publication has already installed this primary GPU packet.
        invalidate(); primary = next; residentField = next.relief;
        viewSurface = Object.freeze({ relief: next.relief, packet: next.packet });
        previousPoint = null; residentKey = null; desiredKey = null;
      }
      const plan = fineReliefPlan(lat, lon);
      if (!Number.isFinite(distance) || distance < 0) throw RangeError('Camera relief view distance');
      if (metresPerPixel !== null && !(Number.isFinite(metresPerPixel) && metresPerPixel >= 0)) throw RangeError('Camera relief pixel footprint');
      const pointVisible = metresPerPixel === null ? distance <= 50000 : metresPerPixel <= (previousPoint ? 36 : 30);
      const point = pointDetail && pointVisible ? pointReliefPlan(lat, lon, previousPoint) : null;
      previousPoint = point;
      const fineKey = (!protectPrimary || primary.relief.detail)
        && keyOf(plan) !== keyOf(primary.relief.detail) ? keyOf(plan) : null;
      const pointKey = point && point.key !== primary.relief.pointRegion?.key ? point.key : null;
      const key = pointKey ? `${fineKey ?? 'actor'}|${pointKey}` : fineKey;
      desiredKey = key;
      if (key === residentKey) {
        if (pending || ready || preparing || loading && !loading.controller.signal.aborted) invalidate();
        return 'resident';
      }
      if (ready?.key === key) return 'ready';
      if (pending?.key === key || loading?.key === key && !loading.controller.signal.aborted) return 'loading';
      if (failedKey === key) return 'failed';
      invalidate();
      if (key === null) {
        ready = { key, primary, generation, field: primary.relief, packet: primary.packet };
        return 'ready';
      }
      pending = { key, primary, geo: { lat, lon, point: pointKey ? point : null }, generation, controller: new AbortController() };
      start(); return 'loading';
    },
    publish(prepareGpu) {
      if (disposed || !ready) return false;
      const candidate = ready;
      if (!current(candidate)) { ready = null; retirePreparation(); return false; }
      if (preparing && preparing.candidate !== candidate) retirePreparation();
      if (preparing?.stage === 'preparing') return false;
      const job = preparing ?? { candidate, controller: new AbortController(), stage: 'preparing', transaction: null };
      let transaction;
      try {
        if (preparing?.stage === 'prepared') {
          transaction = job.transaction; job.transaction = null; preparing = null;
        } else {
          preparing = job;
          transaction = prepareGpu(candidate.packet, { signal: job.controller.signal });
          if (transaction && typeof transaction.then === 'function') {
            track(Promise.resolve(transaction).then(value => {
              job.transaction = value;
              if (preparing !== job || !current(candidate)) return release(job);
              if (typeof value?.commit !== 'function') {
                preparationFailed(job, new TypeError('Camera relief preparation transaction'));
                return release(job);
              }
              job.stage = 'prepared';
            }, failure => preparationFailed(job, failure)));
            transaction = null;
            return false;
          }
          if (preparing === job) preparing = null;
        }
        if (!current(candidate) || job.controller.signal.aborted) return false;
        if (transaction?.isReady) {
          const readyToCommit = transaction.isReady();
          if (typeof readyToCommit !== 'boolean') throw TypeError('Camera relief transaction readiness must be boolean');
          if (!current(candidate) || job.controller.signal.aborted) return false;
          if (!readyToCommit) {
            job.transaction = transaction; job.stage = 'prepared'; preparing = job;
            transaction = null;
            return false;
          }
        }
        transaction.commit(); residentKey = candidate.key; residentField = candidate.field; ready = null; error = null;
        viewSurface = Object.freeze({ relief: candidate.field, packet: candidate.packet });
        return true;
      } catch (failure) {
        if (preparing === job) preparing = null;
        try { transaction?.rollback(); }
        catch (rollback) { throw new AggregateError([failure, rollback], 'Camera relief rollback failed'); }
        preparationFailed(job, failure);
        return false;
      } finally {
        const cleanup = transaction?.dispose();
        if (cleanup && typeof cleanup.then === 'function') track(cleanup);
      }
    },
    retry() {
      if (disposed) throw Error('Camera relief residency disposed');
      retryLoader?.(); error = null; failedKey = undefined;
    },
    pointFrames(frame) { return residentField.pointFrames?.(frame) ?? null; },
    viewSurface() { return viewSurface; },
    stats() {
      const cameraPoint = residentField.cameraPointField
        ?? (residentField.pointField !== primary.relief.pointField ? residentField.pointField : null);
      return { residentKey, desiredKey, loadingKey: loading?.key ?? null,
        readyKey: ready?.key ?? null, generation, error, disposed,
        preparingKey: preparing?.stage === 'preparing' ? preparing.candidate.key : null,
        preparedKey: preparing?.stage === 'prepared' ? preparing.candidate.key : null,
        preparationStage: preparing?.stage ?? 'idle',
        cleanupError: cleanupFailures.length ? String(cleanupFailures[0]?.message || cleanupFailures[0]) : null,
        primaryPointActive: !!primary.relief.pointField,
        cameraPointActive: !!cameraPoint,
        cameraPointCenter: cameraPoint ? [...cameraPoint.center] : null };
    },
    async whenIdle() {
      while (preparationJobs.size) await Promise.all([...preparationJobs]);
      if (cleanupFailures.length) throw new AggregateError(cleanupFailures, 'Camera relief preparation cleanup failed');
    },
    dispose() {
      if (disposed) return;
      disposed = true; invalidate(); disposeLoader?.();
    },
  });
}

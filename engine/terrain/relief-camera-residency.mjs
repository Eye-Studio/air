import { fineReliefPlan } from './fine-relief.mjs';
import { composeReliefInterests } from './relief-interests.mjs';
import { pointReliefPlan } from './point-relief-demand.mjs';

const keyOf = detail => detail ? `${detail.x}/${detail.y}` : null;

/** GPU-only camera interest. The host must install each new actor packet first. */
export function createReliefCameraResidency({ initial, radius, load, disposeLoader, retryLoader,
  pointDetail = !!initial.relief.pointField, protectPrimary = true }) {
  if (typeof pointDetail !== 'boolean') throw TypeError('Camera point relief policy');
  if (typeof protectPrimary !== 'boolean') throw TypeError('Camera primary protection policy');
  let primary = initial, residentKey = null, desiredKey = null;
  let loading = null, pending = null, ready = null;
  let generation = 0, disposed = false, error = null, failedKey;
  let residentField = initial.relief, previousPoint = null;
  let viewSurface = Object.freeze({ relief: initial.relief, packet: initial.packet });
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
        const composed = protectPrimary ? composeReliefInterests(job.primary.overview,
          job.primary.relief, field, { radius }) : field;
        ready = { key: job.key, primary: job.primary, generation: job.generation,
          field: composed, packet: composed.gpuPacket(radius) };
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
        if (pending || ready || loading && !loading.controller.signal.aborted) invalidate();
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
      if (candidate.primary !== primary || candidate.generation !== generation
        || candidate.key !== desiredKey) { ready = null; return false; }
      let transaction;
      try {
        transaction = prepareGpu(candidate.packet);
        transaction.commit(); residentKey = candidate.key; residentField = candidate.field; ready = null; error = null;
        viewSurface = Object.freeze({ relief: candidate.field, packet: candidate.packet });
        return true;
      } catch (failure) {
        try { transaction?.rollback(); }
        catch (rollback) { throw new AggregateError([failure, rollback], 'Camera relief rollback failed'); }
        error = String(failure?.message || failure);
        failedKey = candidate.key; ready = null;
        return false;
      } finally { transaction?.dispose(); }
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
        primaryPointActive: !!primary.relief.pointField,
        cameraPointActive: !!cameraPoint,
        cameraPointCenter: cameraPoint ? [...cameraPoint.center] : null };
    },
    dispose() {
      if (disposed) return;
      disposed = true; invalidate(); disposeLoader?.();
    },
  });
}

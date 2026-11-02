import { CUBE_FACES } from '../geometry/cube-sphere.mjs';
import { snapshotPlanetScreenViews } from './planet-screen-error.mjs';

/** Latest accepted source/LOD ownership. Snapshot/cook are asynchronous host
 * ports; prepare/commit happen only through publish() at an idle frame boundary.
 * One active CPU cook and one latest pending demand, never a per-frame rebuild.
 */
export function createPlanetMeshSceneResidency({ snapshot, cook, prepareGpu, invalidate, plan } = {}) {
  if (![snapshot, cook, prepareGpu, invalidate].every(fn => typeof fn === 'function')) throw TypeError('Planet mesh scene ports');
  if (plan !== undefined && typeof plan !== 'function') throw TypeError('Planet mesh planning port');
  let closed = false, desired = null, pending = null, running = null, ready = null, preparing = null;
  let active = null, sequence = 0, failed = false, error = null, disposal = null;
  let sourceSnapshot = null, sourceLease = null;
  let sourceRevision=0,snapshotCount=0,cookCount=0;
  const jobs = new Set(), cleanupErrors = [];
  let planDesired = null, planPending = null, planReady = null, planError = null, planFailed = false, planSequence = 0, planCount = 0;
  const current = demand => !closed && desired === demand;
  const currentPlan = demand => !closed && planDesired === demand && desired?.generation === demand.generation;
  function retirePlan() { planDesired = planPending = planReady = planError = null; planFailed = false; }
  function track(promise) {
    const job = Promise.resolve(promise).catch(failure => { cleanupErrors.push(failure); }).finally(() => jobs.delete(job));
    jobs.add(job); return job;
  }
  function release(job) {
    if (!job.transaction) return;
    const transaction = job.transaction; job.transaction = null;
    try { track(transaction.dispose()); } catch (failure) { cleanupErrors.push(failure); }
  }
  function retirePreparation() {
    const job = preparing; preparing = null;
    if (job) { job.controller.abort(); release(job); }
  }
  function fail(demand, failure) {
    if (current(demand)) { failed = true; error = failure; ready = null; }
  }
  function start() {
    if (closed || running) return;
    if (!pending) { startPlan(); return; }
    const demand = pending; pending = null;
    const controller = new AbortController(), job = { demand, controller, promise: null }; running = job;
    job.promise = Promise.resolve().then(async () => {
      if (!current(demand) || controller.signal.aborted) return;
      let source;
      if(sourceSnapshot?.source===demand.source&&sourceSnapshot.radius===demand.radius)source=sourceSnapshot.value;
      else {
        snapshotCount++;source=await snapshot(demand.source, { radius: demand.radius, signal: controller.signal });
        if(!closed&&desired?.source===demand.source&&desired.radius===demand.radius) {
          sourceSnapshot={source:demand.source,radius:demand.radius,value:source};
        }
      }
      if (!current(demand) || controller.signal.aborted) return;
      cookCount++;const scene = await cook({ source, radius: demand.radius, generation: demand.generation,
        refine: demand.refine, cells: demand.cells, maxLeaves: demand.maxLeaves }, { signal: controller.signal });
      if (!current(demand) || controller.signal.aborted) return;
      if (!scene || scene.generation !== demand.generation || scene.radius !== demand.radius
        || typeof scene.frame !== 'function') throw TypeError('Planet mesh cooked scene identity');
      ready = { demand, scene };
    }).catch(failure => {
      if (failure?.planetSourceLost === true) sourceSnapshot = null;
      if (!controller.signal.aborted) fail(demand, failure);
    })
      .finally(() => { if (running === job) running = null; start(); });
  }
  function startPlan() {
    if (!plan || sourceLease || !planPending) return;
    const demand = planPending; planPending = null;
    const controller = new AbortController(), job = { demand, controller, promise: null, kind: 'plan' }; running = job;
    job.promise = Promise.resolve().then(async () => {
      if (!currentPlan(demand) || controller.signal.aborted) return;
      let captured;
      if (sourceSnapshot?.source === demand.source && sourceSnapshot.radius === demand.radius) captured = sourceSnapshot.value;
      else {
        snapshotCount++; captured = await snapshot(demand.source, { radius: demand.radius, signal: controller.signal });
        if (!closed && desired?.source === demand.source && desired.radius === demand.radius)
          sourceSnapshot = { source: demand.source, radius: demand.radius, value: captured };
      }
      if (!currentPlan(demand) || controller.signal.aborted) return;
      planCount++;
      const value = await plan({ source: captured, radius: demand.radius, generation: demand.generation,
        views: demand.views, cells: demand.cells, pixelError: demand.pixelError, maxLeaves: demand.maxLeaves, maxLevel: demand.maxLevel,
        primaryGeometry: demand.primaryGeometry }, { signal: controller.signal });
      if (!currentPlan(demand) || controller.signal.aborted) return;
      if (!value || value.generation !== demand.generation || value.radius !== demand.radius || value.gpuAdmitted !== false
        || value.visibilityCertified !== false || value.normalsCertified !== false
        || demand.primaryGeometry && value.kind !== 'air-primary-planet-cover')
        throw TypeError('Planet mesh screen plan identity');
      planReady = { demand, value };
    }).catch(failure => {
      // A cancellation retires the result, not the physical worker failure.
      // Lost residency makes its transferred host snapshot unusable for B/C.
      if (failure?.planetSourceLost === true) sourceSnapshot = null;
      if (currentPlan(demand) && !controller.signal.aborted) { planFailed = true; planError = failure; planReady = null; sourceSnapshot = null; }
    }).finally(() => { if (running === job) running = null; start(); });
  }
  function describe({ source, radius, refine = [], cells = 16, maxLeaves = 512 } = {}) {
    if (!source || typeof source !== 'object' || !Number.isFinite(radius) || radius < 100000
      || !Array.isArray(refine) || refine.length > 4 || !Number.isInteger(cells) || cells < 2 || cells > 128 || (cells & (cells - 1))
      || !Number.isInteger(maxLeaves) || maxLeaves < 6 || maxLeaves > 512) throw TypeError('Planet mesh scene demand');
    const addresses = refine.map(cell => {
      const result = Object.fromEntries(['face', 'level', 'x', 'y'].map(key => [key, cell?.[key]]));
      if (!CUBE_FACES.includes(result.face) || !Number.isInteger(result.level)
        || result.level < 0 || result.level > 23 || ![result.x, result.y].every(n => Number.isInteger(n) && n >= 0 && n < 2 ** result.level)) {
        throw RangeError('Planet mesh scene refinement');
      }
      return Object.freeze(result);
    });
    const key = JSON.stringify([radius, cells, maxLeaves, addresses]);
    return { source, radius, refine: Object.freeze(addresses), cells, maxLeaves, key };
  }
  function request(input, sourceOnly = false) {
    if (closed) throw Error('Planet mesh scene residency closed');
    const description = describe(input);
    if (sourceOnly) description.key += '|source-only';
    const { source, radius, key } = description;
    if (sourceLease) return false;
    if (desired?.source === source && desired.key === key) return false;
    if (sequence >= Number.MAX_SAFE_INTEGER) throw RangeError('Planet mesh scene demand exhausted');
    const sourceChanged = desired?.source !== source || desired.radius !== radius;
    // An LOD cook still describes the same accepted surface. Keep its previous
    // complete cover live until replacement, rather than dropping to raymarch.
    if (sourceChanged) { invalidate(); active = null; }
    const demand = Object.freeze({ ...description,
      generation: 'planet-mesh-' + (++sequence) });
    retirePlan();
    if(sourceChanged){sourceSnapshot=null;sourceRevision++;}
    desired = demand; pending = sourceOnly ? null : demand; ready = null; failed = false; error = null;
    running?.controller.abort(); retirePreparation(); start(); return true;
  }
  function requestPlan(input) {
    if (closed || !plan) throw Error('Planet mesh planning unavailable');
    const description = describe(input);
    if (description.source !== desired?.source || description.radius !== desired.radius) throw Error('Planet screen plan requires current scene source');
    if (sourceLease) return false;
    const views = snapshotPlanetScreenViews(input.views), pixelError = input.pixelError ?? .75, maxLevel = input.maxLevel ?? 30;
    const primaryGeometry = input.primaryGeometry ?? false;
    if (typeof primaryGeometry !== 'boolean') throw TypeError('Planet primary geometry mode');
    if (!Number.isFinite(pixelError) || pixelError <= 0 || pixelError > 32 || !Number.isInteger(maxLevel) || maxLevel < 0 || maxLevel > 30)
      throw RangeError('Planet mesh planning quality budget');
    const key = JSON.stringify([description.key, views, pixelError, maxLevel, primaryGeometry]);
    if (planDesired?.key === key && planDesired.generation === desired.generation) return false;
    if (planSequence >= Number.MAX_SAFE_INTEGER) throw RangeError('Planet mesh planning demand exhausted');
    const demand = Object.freeze({ ...description, views, pixelError, maxLevel, primaryGeometry, key, revision: ++planSequence, generation: desired.generation });
    planDesired = planPending = demand; planReady = planError = null; planFailed = false;
    // Coalesce only planning work; a source/mesh cook owns the same slot and
    // must drain before the newest accepted view can start.
    if (running?.kind === 'plan') running.controller.abort();
    start(); return true;
  }
  function publish() {
    if (closed || sourceLease || failed || !ready || !current(ready.demand)) return false;
    if (preparing) {
      const job = preparing;
      if (!job.transaction || !job.ready) return false;
      try {
        if (job.transaction.isReady) {
          const available = job.transaction.isReady();
          if (typeof available !== 'boolean') throw TypeError('Planet mesh GPU readiness');
          if (!available) return false;
        }
        job.transaction.commit(); active = job.demand; ready = null; preparing = null;
        release(job); return true;
      } catch (failure) {
        try { job.transaction.rollback(); } catch (rollback) {
          const failures = [failure, rollback]; active = null;
          try { invalidate(); } catch (invalidation) { failures.push(invalidation); }
          failure = new AggregateError(failures, 'Planet mesh publication rollback');
        }
        fail(job.demand, failure); preparing = null; release(job); return false;
      }
    }
    // A stale asynchronous preparation can still own the RHI mutex, and a
    // retired resource can still be referenced by submitted GPU work.
    if (jobs.size) return false;
    const job = { demand: ready.demand, transaction: null, ready: false, controller: new AbortController() };
    preparing = job;
    // Invoke synchronously while the host's encoder is idle, not in a microtask
    // that could run after the caller has begun encoding its next frame.
    try {
      const result = prepareGpu(ready.scene, { signal: job.controller.signal });
      track(Promise.resolve(result).then(async transaction => {
        if (!transaction || !['commit', 'rollback', 'dispose'].every(key => typeof transaction[key] === 'function')
          || !['isReady', 'whenReady'].every(key => transaction[key] === undefined || typeof transaction[key] === 'function')) {
          if(typeof transaction?.dispose==='function'){job.transaction=transaction;release(job);}
          throw TypeError('Planet mesh GPU transaction');
        }
        job.transaction = transaction;
        if (!current(job.demand) || preparing !== job || job.controller.signal.aborted) { release(job); return; }
        await transaction.whenReady?.();
        if (!current(job.demand) || preparing !== job || job.controller.signal.aborted) { release(job); return; }
        job.ready = true;
      }).catch(failure => {
        if (!job.controller.signal.aborted) fail(job.demand, failure);
        if (preparing === job) preparing = null;
        release(job);
      }));
    } catch (failure) { fail(job.demand, failure); preparing = null; }
    return false;
  }
  async function whenIdle() {
    while (running || jobs.size) await Promise.all([...(running ? [running.promise] : []), ...jobs]);
  }
  function acquireSource() {
    if (closed) throw Error('Planet mesh scene residency closed');
    if (sourceLease) return null;
    const controller = new AbortController();
    let retired = false, drain = null;
    const check = () => {
      if (closed || retired || sourceLease !== lease) throw Error('Planet mesh source lease retired');
    };
    const lease = Object.freeze({ signal: controller.signal,
      whenIdle() {
        return drain ??= whenIdle().then(() => {
          // Worker input buffers were transferred. A different source cook
          // evicts the old resident field, so its detached snapshot cannot be
          // reused after cancellation/rollback; capture it afresh if needed.
          sourceSnapshot = null;
        });
      },
      prepareAdoption(input, scene, snapshotValue) {
        check();
        if (running || jobs.size || preparing) throw Error('Planet mesh source lease must drain before adoption');
        const description = describe(input);
        if (!scene || scene.radius !== description.radius || typeof scene.frame !== 'function'
          || typeof scene.generation !== 'string' || !scene.generation || !snapshotValue) throw TypeError('Planet mesh source adoption');
        const next = Object.freeze({ ...description, generation: scene.generation });
        const previous = { active, desired, sourceSnapshot, sourceRevision };
        let committed = false;
        return Object.freeze({
          commit() {
            check(); if (committed) return;
            if (active !== previous.active || desired !== previous.desired) throw Error('Stale planet mesh source adoption');
            if (active?.source !== next.source || active.radius !== next.radius) sourceRevision++;
            active = desired = next;
            sourceSnapshot = { source: next.source, radius: next.radius, value: snapshotValue };
            failed = false; error = null; committed = true;
          },
          rollback() {
            check(); if (!committed) return;
            if (active !== next || desired !== next) throw Error('Stale planet mesh source adoption rollback');
            ({ active, desired, sourceSnapshot, sourceRevision } = previous); committed = false;
          },
        });
      },
      invalidate() { check(); active = desired = null; sourceSnapshot = null; invalidate(); },
      dispose() {
        if (retired) return;
        retired = true; controller.abort();
        if (sourceLease === lease) sourceLease = null;
      },
    });
    sourceLease = lease;
    retirePlan();
    // Drain the one existing worker and any prepared GPU transaction, but do
    // not invalidate the complete cover currently being rendered.
    pending = ready = null; desired = active; failed = false; error = null;
    running?.controller.abort(); retirePreparation();
    return lease;
  }
  return Object.freeze({ request: input => request(input),
    requestSource(input) { if (!plan) throw Error('Planet mesh planning unavailable'); return request(input, true); },
    requestPlan, publish, whenIdle, acquireSource,
    getPlan: () => planReady && currentPlan(planReady.demand) ? planReady.value : null,
    getPlanStatus: () => Object.freeze({ state: closed ? 'closed' : !plan ? 'unavailable' : sourceLease ? 'source-preparing'
      : planFailed ? 'error' : planReady ? 'ready' : planPending || running?.kind === 'plan' ? 'preparing' : 'idle',
      revision: planDesired?.revision ?? null, runningRevision: running?.kind === 'plan' ? running.demand.revision : null,
      planCount, error: planError }),
    retryPlan() {
      if (closed || !plan || sourceLease || !planFailed || !planDesired || running) return false;
      planFailed = false; planError = null; sourceSnapshot = null; planPending = planDesired; start(); return true;
    },
    retry() {
      if (closed || sourceLease || !failed || !desired || running || preparing) return false;
      failed = false; error = null; sourceSnapshot=null;pending = desired; start(); return true;
    },
    getStatus: () => Object.freeze({ state: closed ? 'closed' : sourceLease ? 'source-preparing' : failed ? 'error' : active === desired && active ? 'active'
      : ready && !preparing ? 'ready' : running || pending || preparing ? 'preparing' : 'idle',
      generation: desired?.generation ?? null, activeGeneration: active?.generation ?? null, serving: active !== null,
      sourceRevision,lodKey:desired?.key??null,snapshotCount,cookCount,error }),
    dispose() {
      if (disposal) return disposal;
      if (active) { try { invalidate(); } catch (failure) { cleanupErrors.push(failure); } }
      sourceLease?.dispose();
      closed = true; desired = pending = ready = active = sourceSnapshot = null;
      retirePlan();
      running?.controller.abort(); retirePreparation();
      disposal = whenIdle().then(() => { if (cleanupErrors.length) throw new AggregateError(cleanupErrors, 'Planet mesh scene retirement'); });
      return disposal;
    },
  });
}

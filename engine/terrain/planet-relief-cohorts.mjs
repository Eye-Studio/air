/** Join pending CPU source, one shared mesh worker, GPU resources and residency
 * identity. isReady() is polled only at the host's idle publication boundary;
 * asynchronous completions may prepare data but never publish or allocate GPU.
 */
export function createPlanetReliefCohorts({ residency, snapshot, cook, prepareGpu } = {}) {
  if (typeof residency?.acquireSource !== 'function'
    || ![snapshot, cook, prepareGpu].every(fn => typeof fn === 'function')) throw TypeError('Planet relief cohort ports');
  let closed = false, sequence = 0;
  const transactions = new Set();
  function prepare(packet, { source, radius, refine = [], cells = 16, maxLeaves = 512, signal } = {}) {
    if (closed) throw Error('Planet relief cohorts closed');
    signal?.throwIfAborted();
    if (!source || source.packet !== packet || typeof source.relief?.sampleHeight !== 'function'
      || !Number.isFinite(radius) || radius < 100000 || !Array.isArray(refine)) throw TypeError('Planet relief cohort source');
    if (sequence >= Number.MAX_SAFE_INTEGER) throw RangeError('Planet relief cohort generation exhausted');
    const input = { source, radius, refine: refine.map(cell => ({ ...cell })), cells, maxLeaves };
    const generation = 'planet-source-' + (++sequence), controller = new AbortController();
    let state = 'waiting', lease = null, captured = null, scene = null, adoption = null, gpu = null;
    let cpuJob = null, gpuJob = null, disposal = null, failure = null, retired = false, committed = false;
    const abort = () => controller.abort(signal?.reason);
    signal?.addEventListener('abort', abort, { once: true });
    let leaseAbort;
    const check = () => {
      if (closed || retired) throw Error('Planet relief cohort retired');
      controller.signal.throwIfAborted();
      if (state === 'error') throw failure;
    };
    function fail(error) { if (!retired) { failure = error; state = 'error'; } }
    function unwind() {
      const errors = [];
      try { gpu?.rollback(); } catch (error) { errors.push(error); }
      try { adoption?.rollback(); } catch (error) { errors.push(error); }
      committed = false;
      if (errors.length) {
        try { lease?.invalidate(); } catch (error) { errors.push(error); }
        throw new AggregateError(errors, 'Planet relief cohort rollback failed');
      }
    }
    const transaction = Object.freeze({
      isReady() {
        check();
        if (!lease) {
          lease = residency.acquireSource();
          if (!lease) return false;
          leaseAbort = () => controller.abort(lease.signal.reason);
          lease.signal.addEventListener('abort', leaseAbort, { once: true });
          state = 'cooking';
          cpuJob = Promise.resolve().then(async () => {
            await lease.whenIdle(); controller.signal.throwIfAborted();
            captured = await snapshot(source, { radius, signal: controller.signal });
            controller.signal.throwIfAborted();
            scene = await cook({ ...input, source: captured, generation }, { signal: controller.signal });
            controller.signal.throwIfAborted();
            if (scene?.generation !== generation || scene.radius !== radius) throw TypeError('Planet relief cooked scene identity');
            if (!retired) { adoption = lease.prepareAdoption(input, scene, captured); state = 'cpu-ready'; }
          }).catch(fail);
        }
        if (state === 'cpu-ready') {
          // This call must remain synchronous with the publication poll, not
          // move into cpuJob.then(): the renderer may be encoding by then.
          state = 'preparing';
          try {
            gpuJob = Promise.resolve(prepareGpu(packet, scene, { signal: controller.signal })).then(value => {
              gpu = value;
              if (!value || !['commit', 'rollback', 'dispose'].every(key => typeof value[key] === 'function')) {
                throw TypeError('Planet relief GPU transaction');
              }
              if (!retired) state = 'gpu-ready';
            }).catch(fail);
          } catch (error) { fail(error); }
        }
        check();
        if (state !== 'gpu-ready' && !committed) return false;
        if (gpu?.isReady) {
          const ready = gpu.isReady();
          if (typeof ready !== 'boolean') throw TypeError('Planet relief GPU readiness');
          return ready;
        }
        return true;
      },
      commit() {
        check(); if (committed) return;
        if (state !== 'gpu-ready' || gpu?.isReady && gpu.isReady() !== true) throw Error('Planet relief cohort not ready');
        try { gpu.commit(); adoption.commit(); committed = true; state = 'committed'; }
        catch (error) {
          try { unwind(); } catch (rollback) { throw new AggregateError([error, rollback], 'Planet relief cohort commit failed'); }
          throw error;
        }
      },
      rollback() { check(); if (committed) { unwind(); state = 'gpu-ready'; } },
      dispose() {
        if (disposal) return disposal;
        retired = true; controller.abort();
        signal?.removeEventListener('abort', abort);
        disposal = Promise.resolve().then(async () => {
          await cpuJob; await gpuJob;
          await gpu?.dispose?.();
          if (leaseAbort) lease.signal.removeEventListener('abort', leaseAbort);
          lease?.dispose(); transactions.delete(transaction);
        }).catch(error => { disposal = null; throw error; });
        return disposal;
      },
      status: () => retired ? 'retired' : state,
    });
    transactions.add(transaction); return transaction;
  }
  return Object.freeze({ prepare,
    getStatus: () => ({ pending: transactions.size, closed }),
    async dispose() { closed = true; await Promise.all([...transactions].map(value => value.dispose())); },
  });
}

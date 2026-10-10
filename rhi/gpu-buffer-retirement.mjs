/**
 * Caller must exclude unsubmitted encoders and future consumers before retire/dispose.
 * Queue completion proves only the already-submitted prefix, not that caller boundary.
 */
export function createGpuBufferRetirementOwner(device, { maxPendingBatches = 16 } = {}) {
  if (!device || typeof device.queue?.onSubmittedWorkDone !== 'function'
      || typeof device.lost?.then !== 'function') {
    throw new TypeError('GPU device requires queue.onSubmittedWorkDone and device.lost');
  }
  if (!Number.isSafeInteger(maxPendingBatches) || maxPendingBatches < 1) {
    throw new RangeError('maxPendingBatches must be a positive safe integer');
  }
  const owned = new Set(), live = new Set(), batches = new Set();
  const registered = new WeakSet(), destroyed = new WeakSet();
  let closed = false, lost = false, failure = null, disposal = null;
  const remember = error => { failure ??= error instanceof Error ? error : new Error(String(error)); };
  const handled = promise => { promise.catch(() => {}); return promise; };
  const release = buffers => {
    for (const buffer of buffers) {
      if (!destroyed.has(buffer)) {
        buffer.destroy();
        destroyed.add(buffer);
      }
      owned.delete(buffer);
      live.delete(buffer);
    }
  };
  const settleBatches = () => {
    for (const batch of batches) {
      batch.buffers.clear();
      batch.confirm();
    }
  };
  const loss = Promise.resolve(device.lost).then(() => {
    lost = true;
    closed = true;
    try { release(owned); settleBatches(); } catch (error) { remember(error); }
  }, error => {
    remember(error);
    // A rejected loss observer is not evidence of actual device loss.
    return new Promise(() => {});
  });
  const fence = () => {
    if (lost) return Promise.resolve();
    let submitted;
    try {
      // Capture synchronously, before the caller can submit newer work.
      submitted = device.queue.onSubmittedWorkDone();
      if (typeof submitted?.then !== 'function') throw new TypeError('queue fence must be a Promise');
    } catch (error) { submitted = Promise.reject(error); }
    return Promise.race([submitted, loss]);
  };
  const assertOpen = () => {
    if (failure) throw failure;
    if (closed) throw new Error('GPU buffer retirement owner closed');
  };
  const assertCanRetire = () => {
    assertOpen();
    if (batches.size >= maxPendingBatches) throw new Error('GPU buffer retirement backpressure');
  };
  return {
    register(buffer) {
      assertOpen();
      if (!buffer || (typeof buffer !== 'object' && typeof buffer !== 'function')
          || typeof buffer.destroy !== 'function') throw new TypeError('buffer requires destroy()');
      if (registered.has(buffer)) throw new Error('buffer already registered');
      registered.add(buffer);
      owned.add(buffer);
      live.add(buffer);
      return buffer;
    },
    assertCanRetire,
    isLive(buffer) { return live.has(buffer); },
    get failure() { return failure; },
    get pendingBatchCount() { return batches.size; },
    get ownedBufferCount() { return owned.size; },
    get liveBufferCount() { return live.size; },
    retire(buffers) {
      assertCanRetire();
      if (!buffers || typeof buffers[Symbol.iterator] !== 'function') throw new TypeError('buffers must be iterable');
      const captured = new Set();
      for (const buffer of buffers) {
        if (captured.has(buffer) || !live.has(buffer)) throw new Error('retire requires unique registered LIVE buffers');
        captured.add(buffer);
      }
      if (!captured.size) throw new RangeError('retirement batch must not be empty');
      for (const buffer of captured) live.delete(buffer);
      let confirm;
      const confirmed = new Promise(resolve => { confirm = resolve; });
      const batch = { buffers: captured, confirm, promise: null };
      batches.add(batch);
      batch.promise = handled(Promise.race([fence(), confirmed]).then(() => {
        release(captured);
      }).catch(error => {
        if (captured.size) { remember(error); throw error; }
      }).finally(() => {
        captured.clear();
        batches.delete(batch);
      }));
      return batch.promise;
    },
    dispose() {
      closed = true;
      if (disposal) return disposal;
      const attempt = handled(fence().then(async () => {
        release(owned);
        settleBatches();
        await Promise.allSettled([...batches].map(batch => batch.promise));
        failure = null;
      }).catch(error => {
        remember(error);
        disposal = null;
        throw error;
      }));
      disposal = attempt;
      return attempt;
    },
  };
}

/** Legacy liquid helper, preserved for existing callers. */
export function createGpuBufferRetirement(device) {
  const owned = new Set(), transient = new Set();
  let dead = false, disposal = null, watchingLoss = false;
  const destroy = () => {
    for (const buffer of owned) buffer.destroy();
    for (const buffer of transient) buffer.destroy();
    owned.clear(); transient.clear();
  };
  const watchLoss = () => {
    if (!watchingLoss && device.lost) {
      watchingLoss = true;
      device.lost.then(() => { dead = true; destroy(); });
    }
  };
  const fence = () => Promise.resolve().then(() => device.queue.onSubmittedWorkDone());
  return {
    assertLive() { if (dead) throw new Error('GPU owner disposed'); },
    owns(buffer) { return owned.has(buffer) || transient.has(buffer); },
    own(buffer) { owned.add(buffer); return buffer; },
    submitted(buffer) { transient.add(buffer); },
    completion(validation) {
      const captured = [...transient];
      const retirement = fence().then(() => {
        for (const buffer of captured) { buffer.destroy(); transient.delete(buffer); }
      }, error => { watchLoss(); throw error; });
      const completion = Promise.allSettled([validation, retirement]).then(results => {
        const rejected = results.find(result => result.status === 'rejected');
        if (rejected) throw rejected.reason;
      });
      completion.catch(() => {});
      return completion;
    },
    dispose() {
      dead = true;
      if (!disposal) {
        const attempt = fence().then(destroy, error => {
          if (disposal === attempt) disposal = null;
          watchLoss(); throw error;
        });
        disposal = attempt;
      }
      return disposal;
    },
  };
}

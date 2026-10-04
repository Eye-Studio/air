/** Queue-fenced ownership. A failed fence never authorizes buffer destruction. */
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

/** Optional static-view history protocol. The caller must fingerprint ALL ray,
 * depth, medium, Sun, scene and world inputs; this module cannot discover them.
 * A submitted phase is reserved until commit/discard. No GPU resources owned.
 */
export function createSolarCycleLifecycle() {
  let key = null, count = 0, pending = null, disposed = false;
  const live = () => { if (disposed) throw Error('Solar cycle disposed'); };
  const same = (a, b) => a && a.length === b.length && a.every((v, i) => v === b[i]);
  return {
    prepare(fingerprint) {
      live();
      if (pending) throw Error('Commit or discard pending solar cycle');
      if (!(fingerprint instanceof Uint8Array) || fingerprint.length === 0)
        throw TypeError('Nonempty complete solar input fingerprint required');
      const snapshot = Uint8Array.from(fingerprint);
      const reset = !same(key, snapshot);
      const phase = reset ? 0 : count;
      // A complete static history is reused; it must not ingest duplicates.
      const token = Object.freeze({phase: Math.min(phase, 11), reset, reuse: phase === 12});
      pending = {token, snapshot, phase};
      return token;
    },
    commit(token) {
      live();
      if (!pending || pending.token !== token) throw Error('Solar cycle token mismatch');
      key = pending.snapshot;
      count = Math.min(pending.phase + 1, 12);
      pending = null;
    },
    discard(token) {
      live();
      if (!pending || pending.token !== token) throw Error('Solar cycle token mismatch');
      pending = null;
    },
    invalidate() {
      live();
      if (pending) throw Error('Discard pending solar cycle before invalidation');
      key = null; count = 0;
    },
    dispose() {
      if (pending) throw Error('Discard pending solar cycle before disposal');
      disposed = true; key = null; count = 0;
    },
  };
}

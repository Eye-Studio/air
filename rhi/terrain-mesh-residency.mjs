import { createTerrainTrianglePacket } from './terrain-triangle-packet.mjs';

function identity(input) {
  const { source, revision, lod, renderOrigin } = input ?? {};
  if (!source || typeof source !== 'object'
      || ![revision, lod].every(v => Number.isSafeInteger(v) && v >= 0)
      || (!Array.isArray(renderOrigin) && !(renderOrigin instanceof Float64Array))
      || renderOrigin.length !== 3 || !Array.from(renderOrigin).every(Number.isFinite)) {
    throw TypeError('Terrain mesh source/revision/LOD/render origin');
  }
  return Object.freeze({ source, revision, lod, renderOrigin: Object.freeze(Array.from(renderOrigin)) });
}
const same = (a, b) => a && b && a.source === b.source && a.revision === b.revision
  && a.lod === b.lod && a.renderOrigin.every((v, i) => v === b.renderOrigin[i]);

/** Host-neutral resource owner. Sources are immutable within identity/revision.
 * allocate(packet) uploads synchronously and cleans up its own partial failure.
 * A frame lease must be released with completion of ALL its submitted consumers;
 * rejected completion quarantines the resource rather than destroying in-use data.
 */
export function createTerrainMeshResidency({ maxBytes, allocate, destroy } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 48
      || typeof allocate !== 'function' || typeof destroy !== 'function') {
    throw TypeError('Terrain mesh residency budget/adapters');
  }
  let active = null, transaction = null, disposed = false, bytes = 0, inAdapter = false;
  let allocations = 0, destructions = 0, cacheHits = 0;
  const entries = new Set(), pending = new Set(), failures = [];
  function adapterCall(callback, argument) {
    inAdapter = true;
    try {
      const result = callback(argument);
      if (result && typeof result.then === 'function') {
        // A broken adapter must not create an unhandled rejection as well.
        Promise.resolve(result).catch(() => {});
        throw TypeError('Terrain resource adapters must be synchronous');
      }
      return result;
    } finally { inAdapter = false; }
  }
  function collect(entry) {
    if (!entry.retired || entry.refs || entry.quarantined || entry.destroyed) return;
    try {
      adapterCall(destroy, entry.resource);
      entry.destroyed = true; entries.delete(entry); bytes -= entry.byteLength; destructions++;
    } catch (error) {
      entry.quarantined = true; failures.push(error);
    }
  }
  function retire(entry) {
    if (entry) { entry.retired = true; collect(entry); }
  }
  function available() {
    if (disposed) throw Error('Terrain mesh residency disposed');
    if (inAdapter) throw Error('Terrain resource adapter reentry');
  }
  const owner = {
    prepare(descriptor, packed) {
      available();
      if (transaction) throw Error('Finish the previous terrain mesh transaction');
      const key = identity(descriptor), previous = active;
      let candidate;
      const reused = same(key, previous?.key);
      if (reused) { candidate = previous; cacheHits++; }
      else {
        const packet = createTerrainTrianglePacket(packed, { maxBytes: maxBytes - bytes });
        const resource = adapterCall(allocate, packet);
        if (!resource || typeof resource.then === 'function') {
          throw TypeError('Terrain mesh allocation must return a synchronous resource');
        }
        if ([...entries].some(entry => entry.resource === resource)) {
          throw Error('Terrain allocation returned an already-owned resource');
        }
        candidate = { key, resource, byteLength: packet.byteLength, refs: 0,
          retired: false, quarantined: false, destroyed: false,
          metadata: Object.freeze({ ...key, triangleCount: packet.triangleCount,
            errorMeters: packet.errorMeters, sourceErrorMeters: packet.sourceErrorMeters,
            quantizationErrorMeters: packet.quantizationErrorMeters,
            constructionErrorMeters: packet.constructionErrorMeters,
            linearErrorScale: packet.linearErrorScale }) };
        entries.add(candidate); bytes += candidate.byteLength; allocations++;
      }
      let committed = false, closed = false;
      function check() {
        available();
        if (closed || transaction !== tx) throw Error('Terrain mesh transaction closed');
      }
      const tx = Object.freeze({
        resource: candidate.resource, metadata: candidate.metadata, reused,
        commit() { check(); active = candidate; committed = true; },
        rollback() { check(); active = previous; committed = false; },
        dispose() {
          if (closed) return;
          closed = true;
          if (!reused) retire(committed ? previous : candidate);
          if (transaction === tx) transaction = null;
        },
      });
      transaction = tx;
      return tx;
    },
    acquire() {
      available();
      if (!active) return null;
      const entry = active; entry.refs++;
      let released = false;
      return Object.freeze({ resource: entry.resource, metadata: entry.metadata,
        release(completion) {
          if (released) return;
          // Validate before surrendering the lease, so invalid input can be repaired.
          if (!completion || typeof completion.then !== 'function') {
            throw TypeError('Terrain frame release requires a completion promise');
          }
          released = true;
          const task = Promise.resolve(completion).then(() => {
            entry.refs--; collect(entry);
          }, error => {
            entry.refs--; entry.quarantined = true; failures.push(error);
          }).finally(() => pending.delete(task));
          pending.add(task);
        },
      });
    },
    dispose() {
      if (disposed) return;
      if (inAdapter) throw Error('Terrain resource adapter reentry');
      transaction?.dispose();
      disposed = true; retire(active); active = null;
    },
    async whenIdle() {
      while (pending.size) await Promise.all([...pending]);
      if (failures.length) throw new AggregateError([...failures], 'Terrain mesh retirement failed');
      if (disposed && entries.size) throw Error('Terrain mesh has unreleased frame leases');
    },
    stats() {
      return Object.freeze({ disposed, bytes, maxBytes, resources: entries.size,
        allocations, destructions, cacheHits, pendingCompletions: pending.size,
        frameLeases: [...entries].reduce((n, e) => n + e.refs, 0), failures: failures.length,
        active: active?.metadata ?? null, preparing: transaction !== null });
    },
  };
  return Object.freeze(owner);
}

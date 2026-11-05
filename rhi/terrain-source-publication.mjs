import { createRuntimeTerrainMeshSource } from './runtime-terrain-mesh-source.mjs';

/** Connects runtime source snapshots to the resident owner's publication cohort.
 * This owns the supplied mesh owner, not a physics world or GPU device.
 * Camera renderOrigin in the host callback is intentionally not a mesh key.
 */
export function createTerrainSourcePublication({ owner } = {}) {
  if (!owner || !['prepare', 'acquire', 'stats', 'dispose', 'whenIdle'].every(name => typeof owner[name] === 'function')
      || owner.stats().active) throw TypeError('Terrain publication requires an empty resident owner');
  let current = null, pending = null, disposed = false;
  const check = () => { if (disposed) throw Error('Terrain source publication disposed'); };
  return Object.freeze({
    prepare(patch, { revision = 0, lod = 0, previousPatch } = {}) {
      check();
      if (pending) throw Error('Terrain source publication transaction unfinished');
      if (![revision, lod].every(v => Number.isSafeInteger(v) && v >= 0)) throw RangeError('Terrain source revision/LOD');
      if (previousPatch && current && previousPatch !== current.patch) throw Error('Terrain source publication previous patch mismatch');
      const previous = current;
      const record = current?.patch === patch && current.revision === revision
        ? current : { patch, revision, source: createRuntimeTerrainMeshSource(patch) };
      const level = record.source.levels[lod];
      if (!level) throw RangeError('Terrain source LOD index');
      const descriptor = { source: patch, revision, lod, renderOrigin: record.source.renderOrigin };
      const active = owner.stats().active;
      const reusable = active && active.source === patch && active.revision === revision && active.lod === lod
        && active.renderOrigin.every((v, i) => v === descriptor.renderOrigin[i]);
      const transaction = owner.prepare(descriptor, reusable ? undefined : record.source.pack(level.id));
      let closed = false;
      function valid() { check(); if (closed || pending !== tx) throw Error('Terrain source transaction closed'); }
      const tx = Object.freeze({ resource: transaction.resource, metadata: transaction.metadata, reused: transaction.reused,
        commit() { valid(); transaction.commit(); current = record; },
        rollback() { valid(); transaction.rollback(); current = previous; },
        dispose() {
          if (closed) return;
          try { transaction.dispose(); } finally { closed = true; if (pending === tx) pending = null; }
        } });
      pending = tx; return tx;
    },
    acquire() { check(); return owner.acquire(); },
    stats() { return owner.stats(); },
    whenIdle() { return owner.whenIdle(); },
    dispose() {
      if (disposed) return;
      pending?.dispose(); disposed = true; current = null; owner.dispose();
    },
  });
}

import { reliefTileAt, decodeReliefTile } from './relief-tile.mjs';

function cancellable(operation, signal) {
  if (!signal) return operation;
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const stop = () => { signal.removeEventListener('abort', stop); reject(signal.reason); };
    signal.addEventListener('abort', stop, { once: true });
    operation.then(value => {
      signal.removeEventListener('abort', stop); resolve(value);
    }, error => {
      signal.removeEventListener('abort', stop); reject(error);
    });
  });
}

/** Bounded CPU residency only. The host supplies integrity-checked tile IO. */
export function createTiledRelief({ loadTile, maxResident = 4, maxPending = 1 } = {}) {
  if (typeof loadTile !== 'function') throw TypeError('Relief loadTile port required');
  if (!Number.isInteger(maxResident) || maxResident < 1 || maxResident > 16
    || !Number.isInteger(maxPending) || maxPending < 1 || maxPending > 4) throw RangeError('Relief residency budgets');
  const resident = new Map(), pending = new Map(), lifetime = new AbortController();
  let disposed = false, reads = 0, hits = 0;
  function tileFor(address) {
    if (resident.has(address.key)) {
      const tile = resident.get(address.key); resident.delete(address.key); resident.set(address.key, tile);
      hits++; return Promise.resolve(tile);
    }
    if (pending.has(address.key)) return pending.get(address.key);
    if (pending.size >= maxPending) return Promise.reject(Error('Relief in-flight tile budget exceeded'));
    reads++;
    const work = Promise.resolve().then(() => loadTile(address, { signal: lifetime.signal })).then(bytes => {
      if (disposed) throw lifetime.signal.reason;
      const tile = decodeReliefTile(bytes);
      if (tile.key !== address.key) throw Error('Relief loader returned wrong geographic tile');
      resident.set(address.key, tile);
      while (resident.size > maxResident) resident.delete(resident.keys().next().value);
      return tile;
    }).finally(() => pending.delete(address.key));
    pending.set(address.key, work);
    return work;
  }
  return Object.freeze({
    async sampleHeight(lat, lon, { signal } = {}) {
      if (disposed) throw Error('Relief residency disposed');
      if (signal?.aborted) throw signal.reason;
      const address = reliefTileAt(lat, lon);
      const tile = await cancellable(cancellable(tileFor(address), lifetime.signal), signal);
      if (disposed || signal?.aborted) throw signal?.reason || lifetime.signal.reason;
      return tile.sampleHeight(lat, lon);
    },
    stats: () => ({ resident: resident.size, pending: pending.size, maxResident, maxPending, reads, hits, disposed }),
    dispose() { if (!disposed) { disposed = true; lifetime.abort(Error('Relief residency disposed')); resident.clear(); } },
  });
}

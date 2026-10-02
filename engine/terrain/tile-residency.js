(function () {
  'use strict';

  // Host loadTile must decode numeric PNG channels, not colour-managed images.
  function create({ loadTile, maxBytes = 16 * 256 * 256 * 4, concurrency = 2, maxPending = 64, maxSubscribers = 256 } = {}) {
    if (typeof loadTile !== 'function') throw new TypeError('loadTile required');
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new RangeError('invalid maxBytes');
    if (!Number.isInteger(maxPending) || maxPending < 1 || maxPending > 4096) {
      throw new RangeError('maxPending must be 1..4096');
    }
    if (!Number.isInteger(maxSubscribers) || maxSubscribers < 1 || maxSubscribers > 16384) {
      throw new RangeError('maxSubscribers must be 1..16384');
    }
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8) {
      throw new RangeError('concurrency must be 1..8');
    }
    const resident = new Map();
    const pending = new Map();
    let bytes = 0;
    let running = 0;
    let subscribers = 0;
    let disposed = false;

    function abortError() {
      const error = new Error('terrain tile request aborted');
      error.name = 'AbortError';
      return error;
    }

    function keyOf({ z, x, y }) {
      if (!Number.isInteger(z) || z < 0 || z > 15
        || !Number.isInteger(x) || !Number.isInteger(y)
        || x < 0 || y < 0 || x >= 2 ** z || y >= 2 ** z) {
        throw new RangeError('invalid terrain tile coordinates');
      }
      return `${z}/${x}/${y}`;
    }

    function validate(tile) {
      if (tile?.width !== 256 || tile?.height !== 256
        || (tile.channels !== 3 && tile.channels !== 4)
        || !ArrayBuffer.isView(tile.data)
        || Object.prototype.toString.call(tile.data) !== '[object Uint8Array]'
        || tile.data.byteLength !== 256 * 256 * tile.channels) {
        throw new TypeError('invalid numeric terrain tile');
      }
      if (tile.data.byteLength > maxBytes) throw new RangeError('tile exceeds residency budget');
      // Own the allocation: a small view must not retain a huge host backing buffer.
      const data = new Uint8Array(tile.data.byteLength);
      data.set(tile.data);
      return { width: 256, height: 256, channels: tile.channels, data };
    }

    function finish(job, error, tile) {
      if (pending.get(job.key) === job) pending.delete(job.key);
      for (const waiter of job.waiters) {
        subscribers--;
        waiter.cleanup();
        if (error) waiter.reject(error);
        else waiter.resolve(tile);
      }
      job.waiters.clear();
    }

    function pump() {
      if (disposed) return;
      for (const job of pending.values()) {
        if (running >= concurrency) break;
        if (job.started || !job.waiters.size) continue;
        job.started = true;
        running++;
        Promise.resolve().then(() => {
          if (job.controller.signal.aborted) throw abortError();
          return loadTile({ ...job.coords, signal: job.controller.signal });
        })
          .then((result) => {
            if (job.controller.signal.aborted || pending.get(job.key) !== job) {
              throw abortError();
            }
            const tile = validate(result);
            while (bytes + tile.data.byteLength > maxBytes) {
              const oldest = resident.keys().next().value;
              bytes -= resident.get(oldest).data.byteLength;
              resident.delete(oldest);
            }
            resident.set(job.key, tile);
            bytes += tile.data.byteLength;
            finish(job, null, tile);
          }, (error) => finish(job, error))
          .catch((error) => finish(job, error))
          .finally(() => { running--; pump(); });
      }
    }

    function get({ z, x, y, signal } = {}) {
      try {
        if (disposed) throw new Error('terrain residency disposed');
        const key = keyOf({ z, x, y });
        if (signal != null && (typeof signal.aborted !== 'boolean'
          || typeof signal.addEventListener !== 'function'
          || typeof signal.removeEventListener !== 'function')) {
          throw new TypeError('invalid AbortSignal');
        }
        if (signal?.aborted) throw signal.reason || abortError();
        if (resident.has(key)) {
          const tile = resident.get(key);
          resident.delete(key);
          resident.set(key, tile);
          return Promise.resolve(tile);
        }
        if (subscribers >= maxSubscribers) throw new RangeError('terrain subscriber budget exceeded');
        let job = pending.get(key);
        if (!job) {
          if (pending.size >= maxPending) throw new RangeError('terrain pending budget exceeded');
          job = { key, coords: { z, x, y }, controller: new AbortController(), waiters: new Set(), started: false };
          pending.set(key, job);
        }
        return new Promise((resolve, reject) => {
          const waiter = { resolve, reject, cleanup: () => signal?.removeEventListener('abort', onAbort) };
          function onAbort() {
            waiter.cleanup();
            job.waiters.delete(waiter);
            subscribers--;
            reject(signal.reason || abortError());
            if (!job.waiters.size) {
              job.controller.abort();
              if (pending.get(key) === job) pending.delete(key);
              pump();
            }
          }
          job.waiters.add(waiter);
          subscribers++;
          signal?.addEventListener('abort', onAbort, { once: true });
          pump();
        });
      } catch (error) { return Promise.reject(error); }
    }

    function clear() {
      resident.clear();
      bytes = 0;
      for (const job of [...pending.values()]) {
        job.controller.abort();
        finish(job, abortError());
      }
    }

    return {
      get,
      clear,
      dispose() { disposed = true; clear(); },
      stats: () => ({ bytes, tiles: resident.size, pending: pending.size, running, subscribers, maxBytes, concurrency, maxPending, maxSubscribers }),
    };
  }

  const api = { create };
  if (typeof window !== 'undefined') window.EngineTerrainTileResidency = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();

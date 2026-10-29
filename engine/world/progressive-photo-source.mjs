async function readState(response) {
  if (!response.headers.get('content-type')?.startsWith('application/json')) {
    await response.body?.cancel(); throw Error('Detail service response type');
  }
  const reader = response.body.getReader(), parts = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      size += value.length;
      if (size > 16384 || parts.length >= 256) throw Error('Detail service response budget');
      parts.push(value);
    }
  } catch (error) { await reader.cancel(error).catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  return JSON.parse(new TextDecoder().decode(bytes));
}

function pause(signal, milliseconds) {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

function retryDelay(response) {
  const value = response.headers.get('retry-after')?.trim();
  const milliseconds = /^\d+$/.test(value ?? '') ? Number(value) * 1000
    : value ? Date.parse(value) - Date.now() : NaN;
  return Number.isNaN(milliseconds) ? 3000 : Math.min(30000, Math.max(3000, milliseconds));
}

/** Retry only proxy throttling; service responses still pass through strict readers. */
function createThrottledFetch(fetchPort, waitForRetry) {
  return async (url, options) => {
    for (;;) {
      options.signal.throwIfAborted();
      const response = await fetchPort(url, options);
      if (response.status !== 429 || response.headers.get('x-air-world-data') === '1'
        || response.headers.get('content-type')?.startsWith('application/json')) return response;
      await response.body?.cancel();
      await waitForRetry(options.signal, retryDelay(response));
    }
  };
}

/** One bounded acquisition policy for every photographic provider; no atlas/GPU owner. */
export function createProgressivePhotoSource({ root, pack, fetch: fetchPort,
  waitForRetry = pause, signal: lifetime, validate = () => true, deadlineMs = 210000 }) {
  if (typeof waitForRetry !== 'function') throw TypeError('Detail retry wait port');
  if (!Number.isInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 210000) throw RangeError('Detail source deadline');
  const fetchThrottled = createThrottledFetch(fetchPort, waitForRetry);
  const ready = new Map(), failed = new Set();
  let unavailable = false;
  const blocked = key => unavailable || failed.has(key);

  async function resolve(item, signal) {
    const { zoom, x, y, key } = item.tile;
    for (;;) {
      signal.throwIfAborted();
      const response = await fetchThrottled(`${root}/tiles/${zoom}/${x}/${y}.json`,
        { signal, cache: 'no-store', credentials: 'omit' });
      if (![200, 202, 429].includes(response.status)) {
        await response.body?.cancel();
        if (response.status === 404) {
          unavailable = true; throw Error('Detailed imagery host unavailable; planetary parents retained');
        }
        throw Error(`Detailed imagery host HTTP ${response.status}`);
      }
      const state = await readState(response);
      if (state.root !== root || state.key !== key) throw Error('Detailed imagery host address mismatch');
      if (response.status === 200) {
        if (state.status !== 'ready' || state.entry?.key !== key || !validate(state.entry)) {
          throw Error('Detailed imagery host readiness/provenance mismatch');
        }
        return { ...item, entry: state.entry };
      }
      if (response.status === 429 ? state.status !== 'busy'
        : !['queued', 'preparing', 'checking'].includes(state.status)) throw Error('Detailed imagery host state mismatch');
      await waitForRetry(signal, retryDelay(response));
    }
  }

  return {
    has: key => ready.has(key), blocked,
    async load({ key, tiles, signal, cancelSignal = signal, onProgress }) {
      if (!Array.isArray(tiles) || tiles.length > 8) throw RangeError('Progressive photo tile budget');
      cancelSignal.throwIfAborted(); lifetime.throwIfAborted();
      const job = AbortSignal.any([signal, cancelSignal, lifetime, AbortSignal.timeout(deadlineMs)]);
      const images = new Map();
      const ordered = () => tiles.map(item => images.get(item.tile.key)).filter(Boolean);
      const cached = tiles.filter(item => ready.has(item.tile.key));
      const missing = tiles.filter(item => !ready.has(item.tile.key));
      let firstError = null;
      // The visible old side of a moving window must not wait for its new edge.
      for (const item of [...cached, ...missing]) {
        if (firstError && !ready.has(item.tile.key)) break;
        try {
          job.throwIfAborted();
          const cached = ready.get(item.tile.key);
          if (!cached && blocked(key)) throw Error('Detailed imagery source requires explicit retry');
          const entry = cached ? { ...item, entry: cached } : await resolve(item, job);
          const loaded = await pack.load({ tiles: [entry] }, job,
            { fetch: fetchThrottled, deadlineMs });
          ready.delete(item.tile.key); ready.set(item.tile.key, entry.entry);
          while (ready.size > 64) ready.delete(ready.keys().next().value);
          for (const image of loaded) images.set(image.tile.key, image);
        } catch (error) {
          ready.delete(item.tile.key);
          cancelSignal.throwIfAborted(); lifetime.throwIfAborted();
          failed.add(key);
          while (failed.size > 64) failed.delete(failed.values().next().value);
          firstError ??= error;
          if (job.aborted) break;
          continue;
        }
        // Publication is not acquisition: GPU/compositor failures must propagate
        // unchanged, without disabling a healthy provider or discarding its data.
        if (onProgress && images.size < tiles.length) await onProgress(ordered());
      }
      return { images: ordered(), error: firstError };
    },
    retry() { lifetime.throwIfAborted(); unavailable = false; failed.clear(); },
    clear() { ready.clear(); failed.clear(); },
    stats: () => ({ unavailable, failed: failed.size, ready: ready.size }),
  };
}

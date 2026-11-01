import { pointReliefPlan, POINT_RELIEF_HTTP_ROOT as ROOT, POINT_RELIEF_REGION_RECIPE } from './point-relief-demand.mjs';
import { createPointHeightField } from './point-height-field.mjs';
import { createPointRelief } from './point-relief.mjs';

export async function readPointReliefResponse(response, limit) {
  if (!response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel(); throw Error('Point relief response budget');
  }
  const reader = response.body.getReader(), chunks = []; let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      length += value.byteLength;
      if (length > limit || chunks.length >= 16384) throw Error('Point relief response budget');
      chunks.push(value);
    }
  } catch (error) { await reader.cancel(error).catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
  const bytes = new Uint8Array(length); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

function pause(signal, milliseconds) {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

/** Verified same-origin point heights, always applied to the existing radial parent. */
export function createPointReliefLoader({ fetch: fetchPort = globalThis.fetch, crypto = globalThis.crypto,
  deadlineMs = 210000, pollMs = 3000, onStatus = () => {} } = {}) {
  if (typeof fetchPort !== 'function' || typeof crypto?.subtle?.digest !== 'function'
    || typeof onStatus !== 'function' || !Number.isInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 240000
    || !Number.isInteger(pollMs) || pollMs < 1 || pollMs > 3000) throw TypeError('Point relief loader ports/budget');
  const lifetime = new AbortController(), cache = new Map(), absent = new Set();
  let unavailable = false, error = null, status = 'idle';
  function noCoverage(plan, parent, required) {
    status = 'parent'; error = null;
    onStatus({ status, key: plan.key, reason: 'source-coverage' });
    if (required) {
      const failure = Error('Point relief has no source coverage here; retain planetary parent');
      failure.code = 'AIR_POINT_SOURCE_ABSENT'; throw failure;
    }
    return parent;
  }
  async function fetchResponse(url, signal, cachePolicy) {
    for (;;) {
      signal.throwIfAborted();
      const response = await fetchPort(url, { signal, cache: cachePolicy, credentials: 'omit', redirect: 'error' });
      // Nginx admission replies are HTML, not the data service's JSON busy state.
      if (response.status !== 429 || response.headers.get('x-air-world-data') === '1') return response;
      await response.body?.cancel();
      await pause(signal, pollMs);
    }
  }
  return {
    async load(parent, { latitude, longitude, lat = latitude, lon = longitude, plan, radius, signal, required = false } = {}) {
      if (lifetime.signal.aborted) throw Error('Point relief loader disposed');
      signal?.throwIfAborted();
      plan ??= pointReliefPlan(lat, lon);
      if (!plan || unavailable && !cache.has(plan.key)) {
        if (required) throw Error('Point relief support unavailable; retain the live surface generation');
        return parent;
      }
      if (absent.has(plan.key)) return noCoverage(plan, parent, required);
      const job = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(deadlineMs)].filter(Boolean));
      try {
        let field = cache.get(plan.key);
        if (!field) {
          const metadataUrl = `${ROOT}/${plan.file.replace(/\.bin$/, '.json')}`;
          let entry;
          for (;;) {
            job.throwIfAborted(); status = 'loading'; onStatus({ status, key: plan.key });
            const response = await fetchResponse(metadataUrl, job, 'no-store');
            if (response.status === 404) { await response.body?.cancel(); unavailable = true; throw Error('Point relief host unavailable'); }
            if (![200, 202, 429].includes(response.status)) { await response.body?.cancel(); throw Error(`Point relief host HTTP ${response.status}`); }
            if (response.headers.get('x-air-world-data') !== '1'
              || !response.headers.get('content-type')?.startsWith('application/json')) {
              await response.body?.cancel(); throw Error('Point relief service response type');
            }
            const state = JSON.parse(new TextDecoder().decode(await readPointReliefResponse(response, 16384)));
            if (state.root !== ROOT || state.key !== plan.key) throw Error('Point relief service address mismatch');
            job.throwIfAborted();
            if (response.status === 200) {
              if (state.status === 'unavailable' && state.reason === 'source-coverage') {
                absent.add(plan.key);
                while (absent.size > 16) absent.delete(absent.values().next().value);
                return noCoverage(plan, parent, required);
              }
              if (state.status !== 'ready') throw Error('Point relief readiness mismatch');
              entry = state.entry; break;
            }
            if (!['queued', 'checking', 'preparing', 'busy'].includes(state.status)) throw Error('Point relief pending state mismatch');
            await pause(job, pollMs);
          }
          if (entry?.version !== 1 || entry.status !== 'complete-point-region' || entry.recipe !== POINT_RELIEF_REGION_RECIPE
            || entry.key !== plan.key || entry.file !== plan.file || entry.latitude !== plan.latitude || entry.longitude !== plan.longitude
            || entry.resolution !== 30 || entry.width !== 513 || entry.height !== 513 || entry.bytes !== 513 * 513 * 4
            || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw Error('Point relief metadata mismatch');
          const response = await fetchResponse(`${ROOT}/${plan.file}`, job, 'force-cache');
          if (!response.ok || response.headers.get('x-air-world-data') !== '1'
            || !response.headers.get('content-type')?.startsWith('application/octet-stream')) {
            await response.body?.cancel(); throw Error('Point relief asset response');
          }
          const bytes = await readPointReliefResponse(response, entry.bytes);
          if (bytes.length !== entry.bytes) throw Error('Point relief asset length');
          const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
          if (digest !== entry.sha256) throw Error('Point relief asset integrity');
          field = createPointHeightField(bytes, entry);
          const deltaLon = ((field.center[0] - plan.longitude + 540) % 360) - 180;
          if (Math.abs(deltaLon) > field.step[0] * .501 || Math.abs(field.center[1] - plan.latitude) > Math.abs(field.step[1]) * .501
            || field.minimum !== entry.minimum || field.maximum !== entry.maximum
            || field.maximumNeighborDelta.some((v, i) => v !== entry.maximumNeighborDelta?.[i])) throw Error('Point relief geometry/bounds mismatch');
          job.throwIfAborted(); cache.set(plan.key, field);
          while (cache.size > 2) cache.delete(cache.keys().next().value);
        } else { cache.delete(plan.key); cache.set(plan.key, field); }
        job.throwIfAborted();
        const result = Object.freeze({ ...createPointRelief(parent, field, { radius }), pointRegion: plan });
        status = 'ready'; error = null; onStatus({ status, key: plan.key });
        return result;
      } catch (failure) {
        if (signal?.aborted || lifetime.signal.aborted) throw failure;
        if (failure.code === 'AIR_POINT_SOURCE_ABSENT') throw failure;
        status = 'unavailable'; error = String(failure.message || failure); onStatus({ status, key: plan.key, error });
        if (required) throw failure;
        return parent;
      }
    },
    retry() {
      if (lifetime.signal.aborted) throw Error('Point relief loader disposed');
      unavailable = false; error = null; status = 'idle'; absent.clear();
    },
    stats: () => ({ status, error, unavailable, resident: cache.size }),
    dispose() { lifetime.abort(Error('Point relief loader disposed')); cache.clear(); absent.clear(); },
  };
}

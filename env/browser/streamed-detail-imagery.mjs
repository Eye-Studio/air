import { createPlanetDetailPack } from './planet-detail-imagery.mjs';
import { planPlanetDetail } from '../../engine/world/detail-imagery-plan.mjs';
import { planDetailImageryDemand } from '../../engine/world/detail-imagery-demand.mjs';

const ROOT = '/world-data/imagery-detail/worldcover-annual-v2';

async function readState(response) {
  if (!response.headers.get('content-type')?.startsWith('application/json')) throw Error('Detail service response type');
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

function pause(signal, milliseconds = 3000) {
  return new Promise((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

/** Same planetary atlas/material, but geographic demand is not limited to the fixture catalog. */
export function createStreamedDetailPack(options = {}) {
  const fetchPort = options.fetch || globalThis.fetch;
  const waitForRetry = options.waitForRetry || pause;
  if (typeof waitForRetry !== 'function') throw TypeError('Detail retry wait port');
  const residentCache = new Map();
  const prepared = createPlanetDetailPack({ ...options, residentCache });
  const streamed = createPlanetDetailPack({ ...options, root: ROOT, residentCache });
  const lifetime = new AbortController();
  let unavailable = false;
  return {
    plan(parent, view) {
      const local = prepared.plan(parent, view);
      if (unavailable || view.allowDetail === false) return local;
      const localTiles = new Map(local?.tiles.map(item => [item.tile.key, item]) || []);
      for (let maximumZoom = 14; maximumZoom >= 8; maximumZoom--) {
        const demand = planDetailImageryDemand({ ...view, maximumZoom });
        if (!demand) return null;
        const catalog = { tiles: demand.tiles.map(({ tile, latitude, longitude, zoom }) =>
          ({ key: tile.key, latitude, longitude, zoom, file: `tiles/${zoom}/${tile.x}/${tile.y}.png` })) };
        const plan = planPlanetDetail(parent, view, catalog);
        if (plan) {
          if (plan.tiles.every(item => localTiles.has(item.tile.key))) return local;
          const children = plan.tiles.map(item => localTiles.has(item.tile.key)
            ? { ...localTiles.get(item.tile.key), prepared: true } : item);
          // Retain genuine prepared detail/parents for source nodata within eight layers.
          const childKeys = new Set(children.map(item => item.tile.key));
          const extra = [...localTiles.values()].filter(item => !childKeys.has(item.tile.key)
              && item.tile.zoom <= plan.zoom + 1)
            .sort((a, b) => b.tile.zoom - a.tile.zoom).slice(0, 8 - children.length)
            .map(item => ({ ...item, prepared: true }));
          return { ...plan, key: `stream/${plan.key}`, streamed: true,
            tiles: [...extra, ...children].sort((a, b) => a.tile.zoom - b.tile.zoom
              || a.tile.y - b.tile.y || a.tile.x - b.tile.x) };
        }
      }
      return null;
    },
    async load(plan, signal) {
      if (!plan.streamed) return prepared.load(plan, signal);
      const job = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(210000)]);
      try {
        const tiles = [];
        for (const item of plan.tiles) {
          if (item.prepared) { tiles.push(item); continue; }
          const { zoom, x, y, key } = item.tile;
          for (;;) {
            job.throwIfAborted();
            const response = await fetchPort(`${ROOT}/tiles/${zoom}/${x}/${y}.json`,
              { signal: job, cache: 'no-store', credentials: 'omit' });
            if (response.status === 404) {
              await response.body?.cancel(); unavailable = true;
              throw Error('Detailed imagery host unavailable; prepared planetary parents retained');
            }
            if (response.status !== 200 && response.status !== 202 && response.status !== 429) {
              await response.body?.cancel(); throw Error(`Detailed imagery host HTTP ${response.status}`);
            }
            const state = await readState(response);
            if (state.root !== ROOT || state.key !== key) throw Error('Detailed imagery host address mismatch');
            if (response.status === 429) {
              if (state.status !== 'busy') throw Error('Detailed imagery host busy mismatch');
              const retryAfter = response.headers.get('retry-after');
              const delay = /^\d{1,4}$/.test(retryAfter ?? '')
                ? Math.min(30000, Math.max(3000, Number(retryAfter) * 1000)) : 3000;
              // Busy is admission backpressure, not a failed source/cook. The
              // existing view deadline and cancellation still bound this wait.
              await waitForRetry(job, delay);
              continue;
            }
            if (response.status === 200) {
              if (state.status !== 'ready' || state.entry?.key !== key) throw Error('Detailed imagery host readiness mismatch');
              tiles.push({ ...item, entry: state.entry }); break;
            }
            if (!['queued', 'preparing', 'checking'].includes(state.status)) throw Error('Detailed imagery host state mismatch');
            await waitForRetry(job, 3000);
          }
        }
        // Keep the selected geographic order while loading each immutable source root.
        const localImages = await prepared.load({ ...plan, tiles: tiles.filter(item => item.prepared) }, job);
        const remoteImages = await streamed.load({ ...plan, tiles: tiles.filter(item => !item.prepared) }, job);
        const images = new Map([...localImages, ...remoteImages].map(item => [item.tile.key, item]));
        return tiles.map(item => images.get(item.tile.key));
      } catch (error) {
        // Cancellation must never publish an old view. Provider failure can retain real detail.
        signal.throwIfAborted(); lifetime.signal.throwIfAborted();
        const tiles = plan.tiles.filter(item => item.prepared);
        if (!tiles.length) throw error;
        return prepared.load({ ...plan, tiles }, signal);
      }
    },
    source: prepared.source,
    retry() {
      lifetime.signal.throwIfAborted();
      unavailable = false;
    },
    dispose() { lifetime.abort(); prepared.dispose(); streamed.dispose(); },
    stats: () => ({ unavailable, prepared: prepared.stats(), streamed: streamed.stats() }),
  };
}

import { createPlanetDetailPack } from './planet-detail-imagery.mjs';
import { planPlanetDetail } from '../../engine/world/detail-imagery-plan.mjs';
import { planDetailImageryDemand } from '../../engine/world/detail-imagery-demand.mjs';
import { selectImageryProvider, SWISSIMAGE } from '../../engine/world/imagery-provider-policy.mjs';
import { SWISSIMAGE_SOURCE } from '../../engine/world/swissimage-source.mjs';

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

async function readyEntry({ root, item, signal, fetchPort, wait, onUnavailable, validate = () => true }) {
  const { zoom, x, y, key } = item.tile;
  for (;;) {
    signal.throwIfAborted();
    const response = await fetchPort(`${root}/tiles/${zoom}/${x}/${y}.json`,
      { signal, cache: 'no-store', credentials: 'omit' });
    if (![200, 202, 429].includes(response.status)) {
      await response.body?.cancel();
      if (response.status === 404) {
        onUnavailable(); throw Error('Detailed imagery host unavailable; planetary parents retained');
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
    const retryAfter = response.headers.get('retry-after');
    await wait(signal, /^\d{1,4}$/.test(retryAfter ?? '')
      ? Math.min(30000, Math.max(3000, Number(retryAfter) * 1000)) : 3000);
  }
}

/** Same planetary atlas/material, but geographic demand is not limited to the fixture catalog. */
function createWorldcoverDetailPack(options = {}) {
  const fetchPort = options.fetch || globalThis.fetch;
  const waitForRetry = options.waitForRetry || pause;
  if (typeof waitForRetry !== 'function') throw TypeError('Detail retry wait port');
  const residentCache = options.residentCache || new Map();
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
          tiles.push(await readyEntry({ root: ROOT, item, signal: job, fetchPort,
            wait: waitForRetry, onUnavailable: () => { unavailable = true; } }));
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

/** Regional photos refine the same planetary material, never a separate surface. */
export function createStreamedDetailPack(options = {}) {
  const residentCache = new Map();
  const fallback = createWorldcoverDetailPack({ ...options, residentCache });
  const provider = SWISSIMAGE;
  const regional = createPlanetDetailPack({ ...options, residentCache,
    root: provider.baseUrl, source: SWISSIMAGE_SOURCE });
  const fetchPort = options.fetch || globalThis.fetch;
  const wait = options.waitForRetry || pause;
  const lifetime = new AbortController(), failed = new Set(), readyTiles = new Map();
  let unavailable = false;

  function sourceFor(plan, details) {
    const sources = [...new Map(details.filter(item => item.entry?.coveredPixels !== 0)
      .map(item => [item.source?.id || item.source?.label,
      item.source]).filter(([, source]) => source)).values()];
    if (!sources.length) return fallback.source;
    return { label: sources.map(source => source.label).join(' + '), sources,
      sourceResolutionMeters: Math.min(...sources.map(source => source.sourceResolutionMeters)),
      attribution: sources.map(source => source.attribution).join('; '),
      license: sources.map(source => source.license).filter(Boolean).join('; '),
      atlasMetresPerPixel: (plan.bounds.latMax - plan.bounds.latMin) * Math.PI / 180 * 6371000 / plan.height };
  }

  return {
    source: fallback.source, sourceFor,
    plan(parent, view) {
      const base = fallback.plan(parent, view);
      if (unavailable && !readyTiles.size || view.allowDetail === false || !Number.isFinite(view.metresPerPixel)
        || selectImageryProvider(view)?.id !== provider.id) return base;
      // Reserve four of eight compositor layers for genuine coarse photo parents.
      for (let maximumZoom = provider.maxZoom; maximumZoom >= provider.minZoom; maximumZoom--) {
        const demand = planDetailImageryDemand({ ...view, provider, maximumZoom, maxTiles: 4 });
        if (!demand) continue;
        const catalog = { tiles: demand.tiles.map(({ tile, latitude, longitude, zoom }) =>
          ({ key: tile.key, latitude, longitude, zoom, file: `tiles/${zoom}/${tile.x}/${tile.y}.png` })) };
        const fine = planPlanetDetail(parent, view, catalog);
        if (!fine) continue;
        const key = `${provider.id}/${fine.key}`;
        const parents = [...(base?.tiles || [])].filter(item =>
          item.tile.bounds.latMin < fine.bounds.latMax && item.tile.bounds.latMax > fine.bounds.latMin
          && item.tile.bounds.lonMin < fine.bounds.lonMax && item.tile.bounds.lonMax > fine.bounds.lonMin)
          .sort((a, b) => b.tile.zoom - a.tile.zoom).slice(0, 8 - fine.tiles.length)
          .sort((a, b) => a.tile.zoom - b.tile.zoom);
        const blocked = failed.has(key) || unavailable;
        const children = blocked ? fine.tiles.filter(item => readyTiles.has(item.tile.key)) : fine.tiles;
        if (blocked && !children.length) return base;
        return { ...fine, key: blocked ? `${key}/partial` : key, regional: true, blocked,
          source: regional.source, expectedLayerCount: parents.length + fine.tiles.length,
          fallbackPlan: base && { ...base, tiles: parents },
          tiles: [...parents.map(item => ({ ...item, fallback: true })), ...children] };
      }
      return base;
    },
    async load(plan, signal, publishPartial) {
      if (!plan.regional) return fallback.load(plan, signal);
      const job = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(210000)]);
      let parents = [];
      if (plan.fallbackPlan?.tiles.length) {
        try { parents = await fallback.load(plan.fallbackPlan, job); }
        catch { job.throwIfAborted(); }
      }
      // Already verified global detail must not disappear behind a cold source cook.
      if (parents.length && publishPartial && !plan.blocked) { job.throwIfAborted(); await publishPartial(parents); }
      const fineImages = [];
      try {
        const children = plan.tiles.filter(item => !item.fallback);
        for (const item of children) {
          const cached = readyTiles.get(item.tile.key);
          const ready = cached ? { ...item, entry: cached } : await readyEntry({ root: provider.baseUrl, item, signal: job, fetchPort, wait,
            onUnavailable: () => { unavailable = true; },
            validate: entry => entry.source?.id === SWISSIMAGE_SOURCE.id
              && entry.source?.attribution === SWISSIMAGE_SOURCE.attribution
              && Number.isSafeInteger(entry.coveredPixels)
              && entry.coveredPixels >= 0 && entry.coveredPixels <= 512 ** 2 });
          let images;
          try { images = await regional.load({ ...plan, tiles: [ready] }, job); }
          catch (error) { readyTiles.delete(item.tile.key); throw error; }
          readyTiles.delete(item.tile.key); readyTiles.set(item.tile.key, ready.entry);
          while (readyTiles.size > 64) readyTiles.delete(readyTiles.keys().next().value);
          fineImages.push(...images);
          if (publishPartial && fineImages.length < children.length) {
            job.throwIfAborted(); await publishPartial([...parents, ...fineImages]);
          }
        }
        return [...parents, ...fineImages];
      } catch (error) {
        signal.throwIfAborted(); lifetime.signal.throwIfAborted();
        failed.add(plan.key);
        while (failed.size > 64) failed.delete(failed.values().next().value);
        if (!parents.length && !fineImages.length) throw error;
        return [...parents, ...fineImages];
      }
    },
    retry() { lifetime.signal.throwIfAborted(); failed.clear(); unavailable = false; fallback.retry(); },
    dispose() { lifetime.abort(); fallback.dispose(); regional.dispose(); readyTiles.clear(); },
    stats: () => ({ ...fallback.stats(), regionalUnavailable: unavailable,
      regionalFailures: failed.size, regionalReady: readyTiles.size, regional: regional.stats() }),
  };
}

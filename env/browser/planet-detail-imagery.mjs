import preparation from '../../assets/world/imagery/esa-worldcover-2021/annual-v3/preparation.json' with { type: 'json' };
import { WORLDCOVER_SOURCE } from '../../engine/world/worldcover-source.mjs';
import { planPlanetDetail as planDetail, createPlanetDetailPlanner } from '../../engine/world/detail-imagery-plan.mjs';
import { composeGeographicImagery } from '../../engine/world/imagery-composite.mjs';
import { composeDetailInWorker } from './planet-detail-compositor-port.mjs';

const ROOT = '/assets/world/imagery/esa-worldcover-2021/annual-v3';

export function planPlanetDetail(parentPlan, view, catalog = preparation) {
  if (view.allowDetail === false) return null;
  return planDetail(parentPlan, view, catalog);
}

async function imagePixels(image) {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const context = canvas.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  if (!context) throw Error('Detailed imagery pixel reader unavailable');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height).data;
}

export async function composePlanetDetail(plan, parents, details, signal) {
  const layers = [];
  for (let i = 0; i < parents.length; i++) {
    signal?.throwIfAborted();
    layers.push({ width: 512, height: 512,
      bounds: plan.parentPlan.tiles[i].tile.bounds, data: await imagePixels(parents[i]) });
  }
  const children = [];
  for (const detail of details) {
    signal?.throwIfAborted();
    children.push({ width: 512, height: 512,
      bounds: detail.tile.bounds, data: await imagePixels(detail.image) });
  }
  if (typeof Worker === 'function') {
    const data = await composeDetailInWorker({ width: plan.width, height: plan.height,
      bounds: plan.bounds, parents: layers, details: children }, { signal });
    signal?.throwIfAborted();
    return createImageBitmap(new ImageData(data, plan.width, plan.height),
      { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  }
  const data = new Uint8ClampedArray(plan.width * plan.height * 4);
  const latStep = (plan.bounds.latMax - plan.bounds.latMin) / plan.height;
  // Asset publication is infrequent; yield between bounded row batches so UI/menu stays responsive.
  for (let row = 0; row < plan.height; row += 16) {
    signal?.throwIfAborted();
    const height = Math.min(16, plan.height - row);
    const rows = composeGeographicImagery({ width: plan.width, height,
      bounds: { ...plan.bounds, latMax: plan.bounds.latMax - row * latStep,
        latMin: plan.bounds.latMax - (row + height) * latStep }, parents: layers, details: children });
    data.set(rows, row * plan.width * 4);
    // Reuse the host scheduler: nested timers can be clamped in occluded tabs.
    await (globalThis.EngineBootProgress?.yieldTask?.()
      ?? new Promise(resolve => setTimeout(resolve, 0)));
  }
  signal?.throwIfAborted();
  return createImageBitmap(new ImageData(data, plan.width, plan.height),
    { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

export function createPlanetDetailPack({ fetch: fetchPort = globalThis.fetch,
  decode = blob => createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }),
  catalog = preparation, crypto = globalThis.crypto, root = ROOT, residentCache = new Map(),
  source = { ...WORLDCOVER_SOURCE, label: 'ESA WorldCover', years: [2021, 2020],
    attribution: catalog.attribution ?? preparation.attribution } } = {}) {
  if (catalog.version !== 1 || catalog.status !== 'partial-source-integration'
    || !Array.isArray(catalog.tiles) || catalog.tiles.length > 64) throw Error('Detailed imagery catalog');
  if (!(residentCache instanceof Map)) throw Error('Detailed imagery resident cache');
  if (!source || typeof source.label !== 'string' || !source.label.trim()
    || !Number.isFinite(source.sourceResolutionMeters) || source.sourceResolutionMeters <= 0
    || typeof source.attribution !== 'string' || !source.attribution.trim()) {
    throw Error('Detailed imagery source metadata');
  }
  const resident = residentCache, lifetime = new AbortController();
  const plan = createPlanetDetailPlanner(catalog);
  let disposed = false, ioPhase = null;
  return {
    plan: (parent, view) => view.allowDetail === false ? null : plan(parent, view),
    async load(plan, signal, { fetch: loadFetch = fetchPort, deadlineMs = 20000 } = {}) {
      if (typeof loadFetch !== 'function' || !Number.isInteger(deadlineMs)
        || deadlineMs < 1 || deadlineMs > 210000) throw TypeError('Detailed imagery load ports/budget');
      const details = [];
      for (const { tile, entry } of plan.tiles) {
        signal.throwIfAborted(); lifetime.signal.throwIfAborted();
        const residentKey = `${root}/${tile.key}`;
        let image = resident.get(residentKey);
        if (!image) {
          if (entry.file !== `tiles/${tile.zoom}/${tile.x}/${tile.y}.png`
            || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > 2 * 1024 * 1024
            || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw Error('Detailed imagery entry');
          const activity = { kind: 'photo-fetch', key: tile.key, since: performance.now(),
            loadedBytes: 0, totalBytes: entry.bytes };
          ioPhase = activity;
          const stage = kind => { activity.kind = kind; activity.since = performance.now(); };
          try {
            // Progressive callers supply their outer job signal; retries cannot renew it.
            const abort = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(deadlineMs)]);
            const response = await loadFetch(`${root}/${entry.file}?sha256=${entry.sha256}`,
              { signal: abort, cache: 'force-cache', credentials: 'omit' });
            if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')) {
              await response.body?.cancel(); throw Error(`Detailed imagery HTTP ${response.status}`);
            }
            stage('photo-read');
            const bytes = new Uint8Array(entry.bytes), reader = response.body.getReader();
            let used = 0, chunks = 0;
            try {
              for (;;) {
                const { value, done } = await reader.read(); if (done) break;
                if (++chunks > 4096 || used + value.length > bytes.length) throw Error('Detailed imagery transfer budget');
                bytes.set(value, used); used += value.length; activity.loadedBytes = used;
              }
            } catch (error) { await reader.cancel(error).catch(() => {}); throw error; }
            finally { reader.releaseLock(); }
            stage('photo-verify');
            const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
            if (used !== bytes.length || Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== entry.sha256)
              throw Error('Detailed imagery integrity');
            abort.throwIfAborted();
            stage('photo-decode');
            image = await decode(new Blob([bytes], { type: 'image/png' }));
            if (disposed || abort.aborted || image.width !== 512 || image.height !== 512) {
              image.close?.(); throw Error('Detailed imagery decode cancelled/dimensions');
            }
            resident.set(residentKey, image);
          } finally { if (ioPhase === activity) ioPhase = null; }
        }
        resident.delete(residentKey); resident.set(residentKey, image);
        while (resident.size > 16) {
          const oldest = resident.keys().next().value;
          resident.get(oldest).close?.(); resident.delete(oldest);
        }
        details.push({ tile, image, source, entry });
      }
      return details;
    },
    source: Object.freeze({ ...source }),
    dispose() {
      if (disposed) return;
      disposed = true; lifetime.abort();
      for (const image of resident.values()) image.close?.();
      resident.clear();
    },
    stats: () => ({ resident: resident.size, disposed,
      ioPhase: ioPhase && { ...ioPhase, ageMs: Math.max(0, performance.now() - ioPhase.since) } }),
  };
}

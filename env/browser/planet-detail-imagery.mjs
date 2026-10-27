import preparation from '../../assets/world/imagery/esa-worldcover-2021/preparation.json' with { type: 'json' };
import { worldcoverOutputTileAt, WORLDCOVER_SOURCE } from '../../engine/world/worldcover-source.mjs';
import { composeGeographicImagery } from '../../engine/world/imagery-composite.mjs';

const ROOT = '/assets/world/imagery/esa-worldcover-2021';
const mod = (value, divisor) => ((value % divisor) + divisor) % divisor;

export function planPlanetDetail(parentPlan, view, catalog = preparation) {
  if (!Number.isFinite(view.height) || view.height < 0 || view.height > 20000) return null;
  const entry = catalog.tiles.find(item => worldcoverOutputTileAt(view.latitude, view.longitude, item.zoom).key === item.key);
  if (!entry) return null;
  const zoom = entry.zoom, rows = 2 ** zoom, cols = rows * 2, step = 180 / rows;
  const lon = mod(view.longitude + 180, 360) - 180;
  const x = mod(Math.floor((lon + 180) / step - .5), cols);
  const y = Math.max(0, Math.min(rows - 2, Math.floor((90 - view.latitude) / step - .5)));
  const bounds = { latMin: 90 - (y + 2) * step, latMax: 90 - y * step,
    lonMin: -180 + x * step, lonMax: -180 + (x + 2) * step };
  const tiles = [];
  for (let row = 0; row < 2; row++) for (let col = 0; col < 2; col++) {
    const tile = worldcoverOutputTileAt(bounds.latMax - (row + .5) * step,
      bounds.lonMin + (col + .5) * step, zoom);
    const prepared = catalog.tiles.find(item => item.key === tile.key);
    if (prepared) tiles.push({ tile, entry: prepared });
  }
  return { key: `worldcover-window/${zoom}/${x}/${y}/${parentPlan.key}`, zoom,
    width: 1024, height: 1024, bounds, tiles, parentPlan };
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
  for (let i = 0; i < parents.length; i++) layers.push({ width: 512, height: 512,
    bounds: plan.parentPlan.tiles[i].tile.bounds, data: await imagePixels(parents[i]) });
  const children = [];
  for (const detail of details) children.push({ width: 512, height: 512,
    bounds: detail.tile.bounds, data: await imagePixels(detail.image) });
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
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  signal?.throwIfAborted();
  return createImageBitmap(new ImageData(data, plan.width, plan.height),
    { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

export function createPlanetDetailPack({ fetch: fetchPort = globalThis.fetch,
  decode = blob => createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }),
  catalog = preparation, crypto = globalThis.crypto } = {}) {
  if (catalog.version !== 1 || catalog.status !== 'partial-source-integration'
    || !Array.isArray(catalog.tiles) || catalog.tiles.length > 64) throw Error('Detailed imagery catalog');
  const resident = new Map(), lifetime = new AbortController();
  let disposed = false;
  return {
    plan: (parent, view) => planPlanetDetail(parent, view, catalog),
    async load(plan, signal) {
      const details = [];
      for (const { tile, entry } of plan.tiles) {
        signal.throwIfAborted(); lifetime.signal.throwIfAborted();
        let image = resident.get(tile.key);
        if (!image) {
          if (entry.file !== `tiles/${tile.zoom}/${tile.x}/${tile.y}.png`
            || !Number.isSafeInteger(entry.bytes) || entry.bytes < 1 || entry.bytes > 2 * 1024 * 1024
            || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw Error('Detailed imagery entry');
          const abort = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(20000)]);
          const response = await fetchPort(`${ROOT}/${entry.file}?sha256=${entry.sha256}`,
            { signal: abort, cache: 'force-cache', credentials: 'omit' });
          if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png')) {
            await response.body?.cancel(); throw Error(`Detailed imagery HTTP ${response.status}`);
          }
          const bytes = new Uint8Array(entry.bytes), reader = response.body.getReader();
          let used = 0, chunks = 0;
          try {
            for (;;) {
              const { value, done } = await reader.read(); if (done) break;
              if (++chunks > 4096 || used + value.length > bytes.length) throw Error('Detailed imagery transfer budget');
              bytes.set(value, used); used += value.length;
            }
          } catch (error) { await reader.cancel(error).catch(() => {}); throw error; }
          finally { reader.releaseLock(); }
          const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
          if (used !== bytes.length || Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== entry.sha256)
            throw Error('Detailed imagery integrity');
          abort.throwIfAborted();
          image = await decode(new Blob([bytes], { type: 'image/png' }));
          if (disposed || abort.aborted || image.width !== 512 || image.height !== 512) {
            image.close?.(); throw Error('Detailed imagery decode cancelled/dimensions');
          }
          resident.set(tile.key, image);
        }
        resident.delete(tile.key); resident.set(tile.key, image);
        while (resident.size > 8) {
          const oldest = resident.keys().next().value;
          resident.get(oldest).close?.(); resident.delete(oldest);
        }
        details.push({ tile, image });
      }
      return details;
    },
    source: WORLDCOVER_SOURCE,
    dispose() {
      if (disposed) return;
      disposed = true; lifetime.abort();
      for (const image of resident.values()) image.close?.();
      resident.clear();
    },
    stats: () => ({ resident: resident.size, disposed }),
  };
}

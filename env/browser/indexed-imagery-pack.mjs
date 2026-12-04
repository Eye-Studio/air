import { BMNG_PACK } from '../../engine/world/bmng-source.mjs';
import { BMNG_PYRAMID, BMNG_PYRAMID_RECIPE } from '../../engine/world/bmng-pyramid-source.mjs';
import { imageryZoomForHeight } from '../../engine/world/planet-surface-source.mjs';

const LIMIT = 65536;
const SHA = /^[a-f0-9]{64}$/;

function entryValid(entry, file) {
  return entry?.file === file && Number.isInteger(entry.bytes) && entry.bytes > 0
    && entry.bytes <= 2 * 1024 * 1024 && SHA.test(entry.sha256);
}

async function digest(bytes) {
  const hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, value => value.toString(16).padStart(2, '0')).join('');
}

function indexResourcePath(root, url) {
  const pathOnly = url.split('?')[0];
  const prefix = root.endsWith('/') ? root : `${root}/`;
  if (pathOnly.startsWith(prefix)) return pathOnly.slice(prefix.length);
  const marker = '/assets/world/imagery/';
  const start = pathOnly.indexOf(marker);
  if (start !== -1) return pathOnly.slice(start + marker.length);
  const parts = pathOnly.split('/').filter(Boolean);
  return parts.length > 1 ? parts.slice(-2).join('/') : (parts[0] || 'index');
}

async function readJson(fetchPort, root, url, signal, expected) {
  signal?.throwIfAborted();
  let cache = expected ? 'force-cache' : 'no-cache';
  let response = await fetchPort(url, { signal, credentials: 'omit', cache });
  if (!response.ok && response.status === 404 && expected) {
    signal?.throwIfAborted();
    cache = 'reload';
    response = await fetchPort(url, { signal, credentials: 'omit', cache });
  }
  if (!response.ok) throw Error(`Imagery index HTTP ${response.status} · ${indexResourcePath(root, url)} · cache ${cache}`);
  if (Number(response.headers.get('content-length')) > LIMIT) throw Error('Imagery index budget');
  const reader = response.body.getReader(), parts = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > LIMIT || parts.length >= 1024) throw Error('Imagery index budget');
      parts.push(value);
    }
  } catch (error) { await reader.cancel(error).catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
  signal?.throwIfAborted();
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) { bytes.set(part, offset); offset += part.length; }
  if (expected && (size !== expected.bytes || await digest(bytes) !== expected.sha256)) throw Error('Imagery index integrity');
  return JSON.parse(new TextDecoder().decode(bytes));
}

// Root metadata stays small; the owner supplies cancellation and bounds IO.
export function createIndexedImageryPack({ root, fetch: fetchPort = globalThis.fetch, maxColumns = 4, expectedManifest,
  maximumHeight = 1000000 } = {}) {
  if (typeof root !== 'string' || !/^\/assets\/[a-zA-Z0-9/_-]+$/.test(root)) throw Error('Imagery pack root');
  if (typeof fetchPort !== 'function' || !Number.isInteger(maxColumns) || maxColumns < 2 || maxColumns > 8) throw Error('Imagery index residency');
  if (!Number.isFinite(maximumHeight) || maximumHeight < 1 || maximumHeight > 10000000) throw Error('Imagery height budget');
  let manifest = null;
  const columns = new Map(), levels = new Map();
  function validateColumns(value, zoom) {
    if (Object.keys(value.columns || {}).length !== 2 ** (zoom + 1)) throw Error('Incomplete imagery level');
    for (let x = 0; x < 2 ** (zoom + 1); x++) {
      const entry = value.columns[`${zoom}/${x}`];
      if (!entryValid(entry, `columns/${zoom}/${x}.json`) || entry.bytes > LIMIT) throw Error('Invalid imagery column entry');
    }
  }
  async function getManifest(signal) {
    if (manifest) return manifest;
    const url = `${root}/manifest.json${expectedManifest ? `?sha256=${expectedManifest.sha256}` : ''}`;
    const value = await readJson(fetchPort, root, url, signal, expectedManifest);
    if (value.status !== 'complete' || value.tileSize !== 512 || !SHA.test(value.sourceSha256)) throw Error('Incomplete global imagery index');
    if (value.version === 2 && value.zoom === 7 && value.recipe === BMNG_PACK.recipe) validateColumns(value, 7);
    else if (value.version === 3 && value.minZoom === 1 && value.maxZoom === 7
      && value.recipe === BMNG_PYRAMID_RECIPE && value.baseManifestSha256 === BMNG_PACK.sha256) {
      if (Object.keys(value.levels || {}).length !== 7) throw Error('Incomplete imagery pyramid');
      for (let z = 1; z <= 7; z++) if (!entryValid(value.levels[z], `levels/${z}.json`) || value.levels[z].bytes > LIMIT) throw Error('Invalid imagery level entry');
    } else throw Error('Incomplete global imagery index');
    signal?.throwIfAborted();
    manifest = value;
    return manifest;
  }
  async function level(zoom, catalog, signal) {
    if (catalog.version === 2) return catalog;
    let value = levels.get(zoom);
    if (!value) {
      const expected = catalog.levels[zoom];
      value = await readJson(fetchPort, root, `${root}/${expected.file}?sha256=${expected.sha256}`, signal, expected);
      if (value.version !== 1 || value.zoom !== zoom) throw Error('Invalid imagery level');
      validateColumns(value, zoom);
    }
    signal?.throwIfAborted();
    levels.delete(zoom); levels.set(zoom, value);
    while (levels.size > 2) levels.delete(levels.keys().next().value);
    return value;
  }
  async function entry(tile, signal) {
    signal?.throwIfAborted();
    const { x, y, zoom } = tile;
    if (!Number.isInteger(zoom) || zoom < 1 || zoom > 7) return null;
    if (!Number.isInteger(x) || x < 0 || x >= 2 ** (zoom + 1) || !Number.isInteger(y) || y < 0 || y >= 2 ** zoom
      || tile.key !== `imagery/${zoom}/${x}/${y}`) throw Error('Imagery index coordinates');
    const catalog = await getManifest(signal);
    if (catalog.version === 2 && zoom !== 7) return null;
    const index = await level(zoom, catalog, signal), columnKey = `${zoom}/${x}`;
    let column = columns.get(columnKey);
    if (!column) {
      const expected = index.columns[columnKey];
      const value = await readJson(fetchPort, root, `${root}/${expected.file}?sha256=${expected.sha256}`, signal, expected);
      if (value.version !== 1 || Object.keys(value.tiles || {}).length !== 2 ** zoom) throw Error('Invalid imagery column');
      for (let row = 0; row < 2 ** zoom; row++) {
        if (!entryValid(value.tiles[`imagery/${zoom}/${x}/${row}`], `${zoom}/${x}/${row}.jpg`)) throw Error('Invalid imagery tile entry');
      }
      column = value.tiles;
    }
    signal?.throwIfAborted();
    columns.delete(columnKey); columns.set(columnKey, column);
    while (columns.size > maxColumns) columns.delete(columns.keys().next().value);
    return Object.freeze({ ...column[tile.key], root });
  }
  return Object.freeze({ entry, maximumHeight,
    zoomForHeight: height => (manifest?.version === 3 || expectedManifest?.minZoom === 1) ? Math.max(1, imageryZoomForHeight(height)) : 7,
    stats: () => ({ columns: columns.size, levels: levels.size, rootReady: !!manifest }),
    clear: () => { columns.clear(); levels.clear(); manifest = null; } });
}

export function createGlobalImageryPack(options = {}) {
  return createIndexedImageryPack({ ...options, root: BMNG_PYRAMID.root, expectedManifest: BMNG_PYRAMID,
    maximumHeight: 10000000 });
}

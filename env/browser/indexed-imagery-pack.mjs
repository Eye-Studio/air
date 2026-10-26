import { BMNG_PACK } from '../../engine/world/bmng-source.mjs';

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

async function readJson(fetchPort, url, signal, expected) {
  signal?.throwIfAborted();
  const response = await fetchPort(url, { signal, credentials: 'omit', cache: expected ? 'force-cache' : 'no-cache' });
  if (!response.ok) throw Error(`Imagery index HTTP ${response.status}`);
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
export function createIndexedImageryPack({ root, fetch: fetchPort = globalThis.fetch, maxColumns = 4, expectedManifest } = {}) {
  if (typeof root !== 'string' || !/^\/assets\/[a-zA-Z0-9/_-]+$/.test(root)) throw Error('Imagery pack root');
  if (typeof fetchPort !== 'function' || !Number.isInteger(maxColumns) || maxColumns < 2 || maxColumns > 8) throw Error('Imagery index residency');
  let manifest = null;
  const columns = new Map();
  async function getManifest(signal) {
    if (manifest) return manifest;
    const url = `${root}/manifest.json${expectedManifest ? `?sha256=${expectedManifest.sha256}` : ''}`;
    const value = await readJson(fetchPort, url, signal, expectedManifest);
    if (value.version !== 2 || value.status !== 'complete' || value.zoom !== 7 || value.tileSize !== 512
      || value.recipe !== 'bmng-erp7-linear-bilinear-v1' || !SHA.test(value.sourceSha256)
      || Object.keys(value.columns || {}).length !== 256) throw Error('Incomplete global imagery index');
    for (let x = 0; x < 256; x++) {
      const entry = value.columns[`7/${x}`];
      if (!entryValid(entry, `columns/7/${x}.json`) || entry.bytes > LIMIT) throw Error('Invalid imagery column entry');
    }
    signal?.throwIfAborted();
    manifest = value;
    return manifest;
  }
  async function entry(tile, signal) {
    signal?.throwIfAborted();
    if (tile.zoom !== 7) return null;
    const { x, y } = tile;
    if (!Number.isInteger(x) || x < 0 || x >= 256 || !Number.isInteger(y) || y < 0 || y >= 128
      || tile.key !== `imagery/7/${x}/${y}`) throw Error('Imagery index coordinates');
    const catalog = await getManifest(signal);
    let column = columns.get(x);
    if (!column) {
      const expected = catalog.columns[`7/${x}`];
      const value = await readJson(fetchPort, `${root}/${expected.file}?sha256=${expected.sha256}`, signal, expected);
      if (value.version !== 1 || Object.keys(value.tiles || {}).length !== 128) throw Error('Invalid imagery column');
      for (let row = 0; row < 128; row++) {
        if (!entryValid(value.tiles[`imagery/7/${x}/${row}`], `7/${x}/${row}.jpg`)) throw Error('Invalid imagery tile entry');
      }
      column = value.tiles;
    }
    signal?.throwIfAborted();
    columns.delete(x); columns.set(x, column);
    while (columns.size > maxColumns) columns.delete(columns.keys().next().value);
    return Object.freeze({ ...column[tile.key], root });
  }
  return Object.freeze({ entry, stats: () => ({ columns: columns.size, rootReady: !!manifest }),
    clear: () => { columns.clear(); manifest = null; } });
}

export function createGlobalImageryPack(options = {}) {
  return createIndexedImageryPack({ ...options, root: BMNG_PACK.root, expectedManifest: BMNG_PACK });
}

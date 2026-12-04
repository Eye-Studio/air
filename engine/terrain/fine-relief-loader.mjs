import { fineReliefPlan, createFineRelief } from './fine-relief.mjs';
import { TILE_BYTES } from './relief-tile.mjs';
import { ETOPO60_PACK } from './etopo-source.mjs';

const ROOT = '/assets/world/terrain/global/tiles-60s';
const MANIFEST_BYTES = ETOPO60_PACK.manifestBytes;
const MANIFEST_SHA = ETOPO60_PACK.manifestSha256;

async function readVerified(path, size, sha, { fetch, crypto, signal }) {
  signal.throwIfAborted();
  let cache = 'force-cache';
  let response = await fetch(`${ROOT}/${path}`, { signal, cache });
  if (!response.ok && response.status === 404) {
    signal.throwIfAborted();
    cache = 'reload';
    response = await fetch(`${ROOT}/${path}`, { signal, cache });
  }
  if (!response.ok) throw Error(`Fine relief HTTP ${response.status} · ${path} · cache ${cache}`);
  const reader = response.body.getReader(), bytes = new Uint8Array(size);
  let used = 0, chunks = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      signal.throwIfAborted();
      if (++chunks > 16384 || used + value.byteLength > size) throw Error('Fine relief transfer budget');
      bytes.set(value, used); used += value.byteLength;
    }
    if (used !== size) throw Error('Fine relief incomplete transfer');
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== sha) throw Error('Fine relief integrity');
    signal.throwIfAborted();
    return bytes;
  } catch (error) {
    await reader.cancel(error).catch(() => {}); throw error;
  } finally { reader.releaseLock(); }
}

export function createFineReliefLoader({ fetch = globalThis.fetch,
  crypto = globalThis.crypto } = {}) {
  let manifest = null;
  const tiles = new Map();
  let busy = false, disposed = false, active = null;
  return Object.freeze({
    async load(base, { lat, lon, radius, signal } = {}) {
      if (disposed) throw Error('Fine relief loader disposed');
      // The scene coordinator serializes residency changes. Never let one
      // caller's cancellation own a shared in-flight transfer for another.
      if (busy) throw Error('Fine relief load already in progress');
      busy = true;
      active = new AbortController();
      const stop = () => active?.abort(signal?.reason);
      signal?.addEventListener('abort', stop, { once: true });
      if (signal?.aborted) stop();
      try {
        return await loadFineRelief(base, { lat, lon, radius, signal: active.signal, fetch, crypto,
          residency: {
            getManifest: () => manifest,
            setManifest: value => { manifest = value; },
            getTile: key => tiles.get(key),
            setTile: (key, value) => {
              tiles.delete(key); tiles.set(key, value);
              while (tiles.size > 8) tiles.delete(tiles.keys().next().value);
            },
          } });
      } finally {
        signal?.removeEventListener('abort', stop);
        active = null; busy = false;
        if (disposed) { manifest = null; tiles.clear(); }
      }
    },
    dispose() {
      disposed = true; active?.abort(Error('Fine relief loader disposed'));
      manifest = null; tiles.clear();
    },
    get residentTileCount() { return tiles.size; },
  });
}

export async function loadFineRelief(base, { lat, lon, radius, signal,
  fetch = globalThis.fetch, crypto = globalThis.crypto, residency } = {}) {
  signal?.throwIfAborted();
  const plan = fineReliefPlan(lat, lon);
  if (!plan) return base;
  const lifetime = new AbortController(), stop = () => lifetime.abort(signal?.reason);
  signal?.addEventListener('abort', stop, { once: true }); if (signal?.aborted) stop();
  const timer = setTimeout(() => lifetime.abort(Error('Fine relief deadline')), 30000);
  const io = { fetch, crypto, signal: lifetime.signal };
  try {
    let manifest = residency?.getManifest();
    if (!manifest) {
      manifest = JSON.parse(new TextDecoder().decode(await readVerified('manifest.json', MANIFEST_BYTES, MANIFEST_SHA, io)));
      residency?.setManifest(manifest);
    }
    const bytes = [];
    // Four sequential bounded reads: no global dataset fetch or retry storm.
    for (const { x, y } of plan.tiles) {
      const entry = manifest.tiles?.[`relief60/${x}/${y}`];
      if (entry?.file !== `${x}/${y}.airtile` || entry.bytes !== TILE_BYTES || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw Error('Fine relief manifest entry');
      const key = `${entry.file}:${entry.sha256}`;
      let data = residency?.getTile(key);
      if (!data) data = await readVerified(entry.file, TILE_BYTES, entry.sha256, io);
      lifetime.signal.throwIfAborted();
      residency?.setTile(key, data);
      bytes.push(data);
    }
    lifetime.signal.throwIfAborted();
    return createFineRelief(base, bytes, { ...plan, radius });
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}

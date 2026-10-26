import { fineReliefPlan, createFineRelief } from '../../engine/terrain/fine-relief.mjs';
import { TILE_BYTES } from '../../engine/terrain/relief-tile.mjs';

const ROOT = '/assets/world/terrain/global/tiles-60s';
const MANIFEST_BYTES = 433973;
const MANIFEST_SHA = 'd226a28249f8b763c1b38e84d71b6ed6f641fc99ff79ae040018f1f17da1b844';

async function readVerified(path, size, sha, { fetch, crypto, signal }) {
  signal.throwIfAborted();
  const response = await fetch(`${ROOT}/${path}`, { signal, cache: 'force-cache' });
  if (!response.ok) throw Error(`Fine relief ${path}: HTTP ${response.status}`);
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

export async function loadFineRelief(base, { lat, lon, radius, signal,
  fetch = globalThis.fetch, crypto = globalThis.crypto } = {}) {
  const plan = fineReliefPlan(lat, lon);
  if (!plan) return base;
  const lifetime = new AbortController(), stop = () => lifetime.abort(signal?.reason);
  signal?.addEventListener('abort', stop, { once: true }); if (signal?.aborted) stop();
  const timer = setTimeout(() => lifetime.abort(Error('Fine relief deadline')), 30000);
  const io = { fetch, crypto, signal: lifetime.signal };
  try {
    const manifest = JSON.parse(new TextDecoder().decode(await readVerified('manifest.json', MANIFEST_BYTES, MANIFEST_SHA, io)));
    const bytes = [];
    // Four sequential bounded reads: no global dataset fetch or retry storm.
    for (const { x, y } of plan.tiles) {
      const entry = manifest.tiles?.[`relief60/${x}/${y}`];
      if (entry?.file !== `${x}/${y}.airtile` || entry.bytes !== TILE_BYTES || !/^[a-f0-9]{64}$/.test(entry.sha256)) throw Error('Fine relief manifest entry');
      bytes.push(await readVerified(entry.file, TILE_BYTES, entry.sha256, io));
    }
    lifetime.signal.throwIfAborted();
    return createFineRelief(base, bytes, { ...plan, radius });
  } finally { clearTimeout(timer); signal?.removeEventListener('abort', stop); }
}

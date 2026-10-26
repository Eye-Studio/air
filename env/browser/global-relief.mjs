import { decodeGlobalRelief } from '../../engine/terrain/global-relief.mjs';
import { loadFineRelief } from './fine-relief.mjs';

const ROOT = '/assets/world/terrain/global';
const SHA = '28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b';
const SIZE = 9331232;

export async function loadGlobalRelief({ fetch: fetchPort = globalThis.fetch,
  crypto = globalThis.crypto, signal, radius, detail } = {}) {
  const abort = new AbortController();
  const stop = () => abort.abort(signal?.reason);
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  const timer = setTimeout(() => abort.abort(Error('Global relief deadline')), 30000);
  let reader;
  try {
    const response = await fetchPort(`${ROOT}/relief-10min.airdem`, { signal: abort.signal, cache: 'force-cache' });
    if (!response.ok) throw Error(`Global relief HTTP ${response.status}`);
    const length = response.headers.get('content-length');
    if (length !== null && Number(length) !== SIZE) throw Error('Global relief transfer size');
    reader = response.body.getReader();
    const bytes = new Uint8Array(SIZE); let used = 0, chunks = 0;
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      if (used + value.byteLength > SIZE || ++chunks > 16384) throw Error('Global relief transfer budget');
      bytes.set(value, used); used += value.byteLength;
    }
    if (used !== SIZE || abort.signal.aborted) throw Error('Global relief incomplete or cancelled');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== SHA) throw Error('Global relief integrity');
    if (abort.signal.aborted) throw abort.signal.reason;
    let relief = decodeGlobalRelief(bytes);
    if (detail) relief = await loadFineRelief(relief, { ...detail, radius, signal: abort.signal, fetch: fetchPort, crypto });
    return Object.freeze({ relief, packet: relief.gpuPacket(radius), source: relief.detail
      ? 'NOAA ETOPO 2022 / 60 arcsecond window + global overview'
      : 'NOAA ETOPO 2022 / 10 arcminute overview' });
  } catch (error) {
    await reader?.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader?.releaseLock(); clearTimeout(timer); signal?.removeEventListener('abort', stop);
  }
}
if (typeof window !== 'undefined') window.EngineGlobalRelief = Object.freeze({ load: loadGlobalRelief });

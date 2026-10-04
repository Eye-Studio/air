import { assembleLiquidIsoSources } from '../shaders/compute/assemble-liquid-iso.mjs';

export const LIQUID_ISO_SOURCE_FILES = Object.freeze({
  bounds:'liquid-volume-bounds.wgsl', tetra:'liquid-tetra-volume.wgsl', cell:'liquid-cell-volume.wgsl',
  initialize:'liquid-iso-initialize.wgsl', reduce:'liquid-volume-reduce.wgsl', reset:'liquid-iso-reset.wgsl',
  dispatch:'liquid-iso-dispatch.wgsl', control:'liquid-iso-control.wgsl', publication:'liquid-iso-publication.wgsl',
});
const MAX_SOURCE_BYTES = 1024 * 1024;

async function shaderText(response, name) {
  if (!response?.ok || response.redirected || !response.body) {
    try { await response?.body?.cancel?.(); } catch {}
    throw new Error(`${name}: shader response rejected (HTTP ${response?.status ?? 'unknown'})`);
  }
  const reader = response.body.getReader(), chunks = []; let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_SOURCE_BYTES) throw new RangeError(`${name}: shader source exceeds limit`);
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return new TextDecoder('utf-8', { fatal:true }).decode(bytes);
}

/** Bounded source delivery, not shader compilation or runtime acceptance. */
export async function loadLiquidIsoSources({ fetch:fetcher = globalThis.fetch,
  baseUrl = '/shaders/compute/', signal } = {}) {
  if (typeof fetcher !== 'function' || typeof baseUrl !== 'string' || !baseUrl.endsWith('/')) {
    throw new TypeError('liquid iso source loader needs fetch and a directory URL');
  }
  const raw = {};
  for (const [key, name] of Object.entries(LIQUID_ISO_SOURCE_FILES)) {
    signal?.throwIfAborted();
    const response = await fetcher(`${baseUrl}${name}`, { cache:'no-store', redirect:'error', signal });
    raw[key] = await shaderText(response, name);
  }
  signal?.throwIfAborted();
  return assembleLiquidIsoSources(raw);
}

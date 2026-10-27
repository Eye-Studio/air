import { decodeGlobalRelief } from '../../engine/terrain/global-relief.mjs';
import { loadFineRelief, createFineReliefLoader } from './fine-relief.mjs';
import { createReliefResidency } from '../../engine/terrain/relief-residency.mjs';
import { createReliefCameraResidency } from '../../engine/terrain/relief-camera-residency.mjs';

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
    const overview = decodeGlobalRelief(bytes);
    let relief = overview;
    if (detail) relief = await loadFineRelief(relief, { ...detail, radius, signal: abort.signal, fetch: fetchPort, crypto });
    return Object.freeze({ overview, relief, packet: relief.gpuPacket(radius), source: relief.detail
      ? 'NOAA ETOPO 2022 / 60 arcsecond window + global overview'
      : 'NOAA ETOPO 2022 / 10 arcminute overview' });
  } catch (error) {
    await reader?.cancel(error).catch(() => {});
    throw error;
  } finally {
    reader?.releaseLock(); clearTimeout(timer); signal?.removeEventListener('abort', stop);
  }
}
export function createPlanetReliefStream({ apis, body, initial, fetch = globalThis.fetch,
  crypto = globalThis.crypto }) {
  const loader = createFineReliefLoader({ fetch, crypto });
  const h = apis.EngineTerrainHeightGrid;
  return createReliefResidency({ initial, disposeLoader: () => loader.dispose(),
    load: options => loader.load(initial.payload.overview, { ...options, radius: body.radius }),
    async build(relief, { lat, lon, signal }) {
      const factory = await h.createGeographicPatchAsync({ world: apis.EngineWorld,
        body, lat, lon, halfExtent: initial.patch.grid.halfExtent,
        spacing: initial.patch.grid.spacing, verticalDatum: h.EGM2008_VERTICAL_DATUM,
        sampleHeight: (phi, lambda) => relief.sampleHeight(phi, lambda), signal });
      signal.throwIfAborted();
      const encoded = h.encodeMeshBinary(factory.mesh);
      const patch = apis.EngineTerrainRuntimePatch.load(
        apis.EngineTerrainRegionalStream.buildManifest(factory, encoded, body, h),
        encoded.buffer, { heightGrid: h });
      const stream = await apis.EngineBrowserTerrainStream.create({ apis, body,
        initialPatch: patch, globalRelief: relief, fetch, crypto });
      return { patch, stream, payload: Object.freeze({ overview: initial.payload.overview,
        relief, packet: relief.gpuPacket(body.radius), source: relief.detail
          ? 'NOAA ETOPO 2022 / moving 60 arcsecond window + global overview'
          : 'NOAA ETOPO 2022 / 10 arcminute overview' }) };
    },
  });
}
export function createPlanetCameraRelief({ initial, radius, fetch = globalThis.fetch,
  crypto = globalThis.crypto }) {
  const loader = createFineReliefLoader({ fetch, crypto });
  return createReliefCameraResidency({ initial, radius,
    load: (overview, options) => loader.load(overview, options),
    disposeLoader: () => loader.dispose() });
}
if (typeof window !== 'undefined') window.EngineGlobalRelief = Object.freeze({
  load: loadGlobalRelief, createStream: createPlanetReliefStream,
  createCameraStream: createPlanetCameraRelief });

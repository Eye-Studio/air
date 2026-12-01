import { decodeGlobalRelief } from './global-relief.mjs';
import { loadFineRelief, createFineReliefLoader } from './fine-relief-loader.mjs';
import { createReliefResidency } from './relief-residency.mjs';
import { createReliefCameraResidency } from './relief-camera-residency.mjs';
import { fineReliefPlan } from './fine-relief.mjs';
import { pointReliefPlan } from './point-relief-demand.mjs';
import { createPointReliefLoader } from './point-relief-loader.mjs';
import { COPERNICUS_GLO30_NOTICE, COPERNICUS_GLO30_DISCLAIMER } from './copernicus-source.mjs';
const POINT_NOTICE = `${COPERNICUS_GLO30_NOTICE} / ${COPERNICUS_GLO30_DISCLAIMER}`;

const ROOT = '/assets/world/terrain/global';
const SHA = '28478f92101a14891c14cebcb5025b21fa5592704e200456907b69f1504e167b';
const SIZE = 9331232;

async function loadOverviewRelief({ fetch: fetchPort, crypto, signal }) {
  signal?.throwIfAborted();
  const abort = new AbortController();
  const stop = () => abort.abort(signal?.reason);
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  let timer;
  const progress = () => {
    clearTimeout(timer);
    timer = setTimeout(() => abort.abort(Error('Global relief deadline')), 30000);
  };
  // A slow but advancing LAN transfer is not a stalled request. Bound inactivity
  // separately from the whole verified 9.3 MB transfer, including verification.
  progress();
  const totalTimer = setTimeout(() => abort.abort(Error('Global relief total deadline')), 180000);
  let reader;
  try {
    abort.signal.throwIfAborted();
    const response = await fetchPort(`${ROOT}/relief-10min.airdem`, { signal: abort.signal, cache: 'force-cache', priority: 'high' });
    abort.signal.throwIfAborted();
    if (!response.ok) throw Error(`Global relief HTTP ${response.status}`);
    progress();
    const length = response.headers.get('content-length');
    const encoding = response.headers.get('content-encoding');
    // Fetch exposes decoded bytes, but Content-Length can describe gzip/br bytes.
    if ((!encoding || encoding.toLowerCase() === 'identity') && length !== null && Number(length) !== SIZE) throw Error('Global relief transfer size');
    reader = response.body.getReader();
    const bytes = new Uint8Array(SIZE); let used = 0, chunks = 0;
    for (;;) {
      const { done, value } = await reader.read(); abort.signal.throwIfAborted(); if (done) break;
      if (used + value.byteLength > SIZE || ++chunks > 16384) throw Error('Global relief transfer budget');
      bytes.set(value, used); used += value.byteLength;
      if (value.byteLength) progress();
    }
    abort.signal.throwIfAborted();
    if (used !== SIZE) throw Error('Global relief incomplete transfer');
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    abort.signal.throwIfAborted();
    if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== SHA) throw Error('Global relief integrity');
    const overview = decodeGlobalRelief(bytes);
    abort.signal.throwIfAborted();
    return overview;
  } catch (error) {
    await reader?.cancel(abort.signal.aborted ? abort.signal.reason : error).catch(() => {});
    abort.signal.throwIfAborted();
    throw error;
  } finally {
    reader?.releaseLock(); clearTimeout(timer); clearTimeout(totalTimer); signal?.removeEventListener('abort', stop);
  }
}

async function loadBaseRelief({ fetch: fetchPort = globalThis.fetch,
  crypto = globalThis.crypto, signal, radius, detail } = {}) {
  // Overview transfer/verification owns only its own deadline. Fine relief has
  // a separate bounded lifetime; never pass it the almost-expired overview one.
  const overview = await loadOverviewRelief({ fetch: fetchPort, crypto, signal });
  signal?.throwIfAborted();
  let relief = overview;
  try {
    if (detail) relief = await loadFineRelief(overview, { ...detail, radius, signal, fetch: fetchPort, crypto });
  } catch (error) {
    signal?.throwIfAborted();
    throw error;
  }
  signal?.throwIfAborted();
  const packet = relief.gpuPacket(radius);
  signal?.throwIfAborted();
  return Object.freeze({ overview, relief, packet, source: relief.detail
    ? 'NOAA ETOPO 2022 / 60 arcsecond window + global overview'
    : 'NOAA ETOPO 2022 / 10 arcminute overview' });
}

export async function loadGlobalRelief(options = {}) {
  const base = await loadBaseRelief(options);
  if (!options.detail?.point) return base;
  const loader = createPointReliefLoader({ fetch: options.fetch, crypto: options.crypto });
  try {
    const relief = await loader.load(base.relief, { ...options.detail,
      radius: options.radius, signal: options.signal });
    return Object.freeze({ ...base, relief, packet: relief.gpuPacket(options.radius),
      pointStatus: loader.stats(), source: relief.pointField
        ? 'Copernicus GLO-30 DSM / EGM2008 + ETOPO planetary parent' : base.source,
      sourceNotice: relief.pointField ? POINT_NOTICE : null });
  } finally { loader.dispose(); }
}

export function createPlanetReliefStream({ apis, body, initial, fetch = globalThis.fetch,
  crypto = globalThis.crypto, pointDetail = false, createTerrainStream }) {
  if (typeof createTerrainStream !== 'function') throw TypeError('Planet relief terrain-stream host port required');
  const loader = createFineReliefLoader({ fetch, crypto });
  const pointEnabled = pointDetail;
  const pointLoader = pointEnabled ? createPointReliefLoader({ fetch, crypto }) : null;
  const h = apis.EngineTerrainHeightGrid;
  const fineKey = plan => plan ? `${plan.x}/${plan.y}` : 'overview';
  const keyOf = interest => `${fineKey(interest?.fine)}|${interest?.point?.key ?? 'none'}`;
  return createReliefResidency({ initial,
    ...(pointEnabled ? {
      initialKey: keyOf({ fine: initial.payload.relief.detail, point: initial.payload.relief.pointRegion }),
      planInterest: (lat, lon, previous) => ({ fine: fineReliefPlan(lat, lon),
        point: pointReliefPlan(lat, lon, previous?.point) }), keyOf,
    } : {}),
    disposeLoader: () => { loader.dispose(); pointLoader?.dispose(); },
    retryLoader: () => pointLoader?.retry(),
    async load(options) {
      const parent = await loader.load(initial.payload.overview, { ...options, radius: body.radius });
      return pointLoader ? pointLoader.load(parent, { ...options, plan: options.interest?.point, radius: body.radius, required: true }) : parent;
    },
    async build(relief, { lat, lon, signal }) {
      const factory = await h.createGeographicPatchAsync({ world: apis.EngineWorld,
        body, lat, lon, halfExtent: initial.patch.grid.halfExtent,
        spacing: relief.pointField ? Math.min(4, initial.patch.grid.spacing) : initial.patch.grid.spacing,
        verticalDatum: h.EGM2008_VERTICAL_DATUM,
        sampleHeight: (phi, lambda) => relief.sampleHeight(phi, lambda), signal });
      signal.throwIfAborted();
      const encoded = h.encodeMeshBinary(factory.mesh);
      const patch = apis.EngineTerrainRuntimePatch.load(
        apis.EngineTerrainRegionalStream.buildManifest(factory, encoded, body, h),
        encoded.buffer, { heightGrid: h });
      const stream = await createTerrainStream({ apis, body,
        initialPatch: patch, globalRelief: relief, fetch, crypto });
      return { patch, stream, payload: Object.freeze({ overview: initial.payload.overview,
        sourceNotice: relief.pointField ? POINT_NOTICE : null,
        relief, packet: relief.gpuPacket(body.radius), source: relief.pointField
          ? 'Copernicus GLO-30 DSM / moving shared EGM2008 field + ETOPO parent' : relief.detail
          ? 'NOAA ETOPO 2022 / moving 60 arcsecond window + global overview'
          : 'NOAA ETOPO 2022 / 10 arcminute overview' }) };
    },
  });
}
export function createPlanetCameraRelief({ initial, radius, fetch = globalThis.fetch,
  crypto = globalThis.crypto, pointDetail = !!initial.relief.pointField, protectPrimary = true }) {
  if (typeof pointDetail !== 'boolean') throw TypeError('Camera point relief policy');
  const loader = createFineReliefLoader({ fetch, crypto });
  const pointLoader = pointDetail ? createPointReliefLoader({ fetch, crypto }) : null;
  return createReliefCameraResidency({ initial, radius, pointDetail, protectPrimary,
    async load(overview, options) {
      const parent = await loader.load(overview, options);
      return pointLoader && options.point ? pointLoader.load(parent, {
        ...options, plan: options.point, radius, required: protectPrimary }) : parent;
    },
    retryLoader: () => pointLoader?.retry(),
    disposeLoader: () => { loader.dispose(); pointLoader?.dispose(); } });
}

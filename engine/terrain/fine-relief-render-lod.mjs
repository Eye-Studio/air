import { fineReliefBlendWeight, fineReliefSourceSnapshot, FINE_SIZE } from './fine-relief.mjs';
import { isOwnedReliefLodAsset } from './relief-lod-asset.mjs';
import { sampleReliefLod } from './relief-lod-pyramid.mjs';
import { isOwnedGlobalRelief, globalReliefHeightRange } from './global-relief.mjs';

const wrap = value => ((value % 360) + 360) % 360;
const hex = bytes => [...bytes].map(n => n.toString(16).padStart(2, '0')).join('');
const preparedSources = new WeakMap();
const ownedViews = new WeakMap();

function prepareSource(canonical) {
  const cached = preparedSources.get(canonical);
  if (cached) return cached;
  const source = fineReliefSourceSnapshot(canonical);
  if (!isOwnedGlobalRelief(source.base)) throw TypeError('Owned decoded global parent required');
  const pending = (async () => {
    const rawBytes = new Uint8Array(source.heights.length * 4), view = new DataView(rawBytes.buffer);
    source.heights.forEach((n, i) => view.setFloat32(i * 4, n, true));
    const generation = hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', rawBytes)));
    const packet = canonical.gpuPacket(source.radius);
    const canonicalPacketSha256 = hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256',
      new Uint8Array(packet.buffer, packet.byteOffset, packet.byteLength))));
    // Cache metadata, not duplicate fine/global height arrays.
    const { heights, ...metadata } = source;
    return { ...metadata, generation, canonicalPacketSha256, views: new WeakMap() };
  })();
  preparedSources.set(canonical, pending);
  pending.catch(() => { if (preparedSources.get(canonical) === pending) preparedSources.delete(canonical); });
  return pending;
}

/** CPU blend adapter only. No canonical-contact or existing binding18 packet replacement. */
export async function createFineReliefRenderLod(canonical, asset) {
  if (!isOwnedReliefLodAsset(asset)) throw TypeError('Verified owned LOD asset required');
  if (asset.sourceWidth !== FINE_SIZE || asset.sourceHeight !== FINE_SIZE) throw Error('Fine LOD source dimensions');
  const source = await prepareSource(canonical);
  const { generation, canonicalPacketSha256 } = source;
  if (generation !== asset.sourceGeneration) throw Error('Fine LOD source generation');
  const cached = source.views.get(asset);
  if (cached) return cached;
  const coarse = asset.levelIndex ? { width: asset.width, height: asset.height, heights: asset.heights } : null;
  const errors = coarse ? asset.cellErrorBoundsM : null;
  let magnitude = Math.max(1, Math.abs(source.minimum), Math.abs(source.maximum),
    Math.abs(source.parentMinimum), Math.abs(source.parentMaximum));
  if (coarse) for (const h of coarse.heights) magnitude = Math.max(magnitude, Math.abs(h));
  // A weight-scaled raw guard alone can vanish below parent-height rounding at a seam.
  const blendRoundoffM = 256 * Number.EPSILON * magnitude;
  const coordinates = (lat, lon) => ({ east: wrap(lon + 180 - source.x * 5), south: 90 - source.y * 5 - lat });
  function evaluate(lat, lon, bounded) {
    if (!coarse) {
      const height = canonical.sampleHeight(lat, lon);
      if (!bounded) return height;
      const p = coordinates(lat, lon);
      return { height, errorBoundM: 0, weight: fineReliefBlendWeight(p.east, p.south) };
    }
    // Parent validates geographic inputs exactly as the original field does.
    const parent = source.base.sampleHeight(lat, lon), p = coordinates(lat, lon);
    const weight = fineReliefBlendWeight(p.east, p.south);
    if (!weight) return bounded ? { height: parent, errorBoundM: 0, weight: 0 } : parent;
    const u = (p.east * 60 + .5) / (FINE_SIZE - 1), v = (p.south * 60 + .5) / (FINE_SIZE - 1);
    const height = parent + (sampleReliefLod(coarse, u, v) - parent) * weight;
    if (!bounded) return height;
    const ix = Math.min(coarse.width - 2, Math.floor(u * (coarse.width - 1)));
    const iy = Math.min(coarse.height - 2, Math.floor(v * (coarse.height - 1)));
    return { height, errorBoundM: errors[iy * (coarse.width - 1) + ix] * weight + blendRoundoffM, weight };
  }
  const render = Object.freeze({ model: 'fine-relief-render-lod-cpu-v1', runtimeAdmitted: false,
    sourceGeneration: generation, canonicalPacketSha256, artifactSha256: asset.artifactSha256, levelIndex: asset.levelIndex,
    geography: Object.freeze({ x: source.x, y: source.y, radius: source.radius, verticalCrs: 3855 }),
    detail: canonical.detail, blendRoundoffM,
    maximumCanonicalErrorM: asset.levelIndex ? asset.errorBoundM + blendRoundoffM : 0,
    sampleHeight: (lat, lon) => evaluate(lat, lon, false),
    sampleHeightWithBound: (lat, lon) => evaluate(lat, lon, true) });
  ownedViews.set(render, { source, asset, blendRoundoffM, certificate: null });
  source.views.set(asset, render);
  return render;
}

/** Sampling-only versioned packet. Disabled header deliberately denies legacy root use. */
export function createFineReliefLodSamplingPacket(render) {
  const data = ownedViews.get(render);
  if (!data) throw TypeError('Owned fine render LOD required');
  const { source, asset } = data;
  const parent = source.base.gpuPacket(source.radius);
  const parentCount = parent[2] * parent[3];
  if (parent[0] !== 1 || parent[9] !== 0 || parent[15] !== 0 || parent.length !== 16 + parentCount) {
    throw Error('Single owned global parent required');
  }
  source.parentHeader ??= Object.freeze(Array.from(parent.subarray(0, 16)));
  const descriptor = parent.length, offset = descriptor + 8;
  const heights = asset.heights;
  const packet = new Float32Array(offset + heights.length);
  packet.set(parent);
  // Bounds/Lipschitz for tracing must be certified separately, not inherited.
  packet.set([5, 0, parent[2], parent[3], 0, 0, 0, parent[7], parent[8],
    offset, asset.width, source.x, source.y, .5, 10800, descriptor]);
  packet.set([1, asset.width, asset.height, offset, asset.levelIndex, 601, 60, .5], descriptor);
  packet.set(heights, offset);
  return Object.freeze({ abi: 'air-fine-relief-lod-sampling-v1', runtimeAdmitted: false,
    sourceGeneration: render.sourceGeneration, canonicalPacketSha256: render.canonicalPacketSha256,
    artifactSha256: render.artifactSha256, geography: render.geography, levelIndex: asset.levelIndex,
    get words() { return packet.slice(); } });
}

/** Ideal radial-field bound for r >= minimumRadiusM; not a GPU rounding certificate. */
export function fineReliefLodTraceBounds(render) {
  const data = ownedViews.get(render);
  if (!data) throw TypeError('Owned fine render LOD required');
  if (data.traceBounds) return data.traceBounds;
  const { source, asset } = data;
  if (!source.parentHeader) {
    const packet = source.base.gpuPacket(source.radius);
    source.parentHeader = Object.freeze(Array.from(packet.subarray(0, 16)));
  }
  const parent = source.parentHeader, heights = asset.heights, w = asset.width, h = asset.height;
  let fineMinimum = Infinity, fineMaximum = -Infinity, dx = 0, dy = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const at = y * w + x, value = heights[at];
    fineMinimum = Math.min(fineMinimum, value); fineMaximum = Math.max(fineMaximum, value);
    if (x) dx = Math.max(dx, Math.abs(value - heights[at - 1]));
    if (y) dy = Math.max(dy, Math.abs(value - heights[at - w]));
  }
  const padding = 256 * Number.EPSILON;
  const heightGuard = padding * Math.max(1, Math.abs(parent[4]), Math.abs(parent[5]),
    Math.abs(fineMinimum), Math.abs(fineMaximum));
  const minimumHeightM = Math.min(parent[4], fineMinimum) - heightGuard;
  const maximumHeightM = Math.max(parent[5], fineMaximum) + heightGuard;
  const minimumRadiusM = source.radius + minimumHeightM;
  if (!Number.isFinite(minimumRadiusM) || !(minimumRadiusM > source.radius * .5)
    || !Number.isFinite(source.radius + maximumHeightM)) throw RangeError('LOD trace radial domain');
  const maxLatitude = Math.max(Math.abs(90 - source.y * 5), Math.abs(80 - source.y * 5));
  const cosine = Math.cos(maxLatitude * Math.PI / 180);
  const perRadian = (60 * (w - 1) / 601) * (180 / Math.PI);
  const parentSlopeUpperBound = Math.sqrt(Math.max(0, parent[6] ** 2 - 1))
    * ((source.radius + parent[4]) / minimumRadiusM) * (1 + padding);
  const fineSlopeUpperBound = Math.hypot(dx / cosine, dy) * perRadian / minimumRadiusM * (1 + padding);
  source.blendParentRange ??= globalReliefHeightRange(source.base, {
    south: 80 - source.y * 5, north: 90 - source.y * 5,
    west: source.x * 5 - 180, longitudeSpan: 10 });
  const range = source.blendParentRange;
  const difference = Math.max(Math.abs(fineMinimum - range.maximum), Math.abs(fineMaximum - range.minimum));
  const blendSlopeUpperBound = difference * (3 * 180 / Math.PI) / minimumRadiusM
    * Math.hypot(1 / cosine, 1) * (1 + padding);
  const tangentSlopeUpperBound = (Math.max(parentSlopeUpperBound, fineSlopeUpperBound)
    + blendSlopeUpperBound) * (1 + padding);
  const fieldLipschitzUpperBound = Math.hypot(1, tangentSlopeUpperBound) * (1 + padding);
  const bits = new Uint32Array(1), rounded = new Float32Array(bits.buffer);
  rounded[0] = fieldLipschitzUpperBound;
  if (rounded[0] < fieldLipschitzUpperBound) bits[0]++;
  const fieldLipschitzF32UpperBound = rounded[0];
  if (![parentSlopeUpperBound, fineSlopeUpperBound, blendSlopeUpperBound,
    fieldLipschitzUpperBound, fieldLipschitzF32UpperBound].every(Number.isFinite)) {
    throw RangeError('LOD trace bound overflow');
  }
  data.traceBounds = Object.freeze({ model: 'fine-relief-lod-trace-bound-cpu-v1', runtimeAdmitted: false,
    numericModel: 'ideal-radial-field-with-cpu-f64-engineering-padding', gpuErrorCertified: false,
    domain: 'ray-segments-with-radius-at-least-minimumRadiusM', globalEuclideanLipschitzCertified: false,
    sourceGeneration: render.sourceGeneration, canonicalPacketSha256: render.canonicalPacketSha256,
    artifactSha256: render.artifactSha256, geography: render.geography, levelIndex: render.levelIndex,
    minimumHeightM, maximumHeightM, minimumRadiusM, parentSlopeUpperBound, fineSlopeUpperBound,
    blendParentMinimumHeightM: range.minimum, blendParentMaximumHeightM: range.maximum,
    parentRangeScope: range.scope, parentRangeSupportCells: range.supportCells,
    blendSlopeUpperBound, tangentSlopeUpperBound, fieldLipschitzUpperBound, fieldLipschitzF32UpperBound });
  return data.traceBounds;
}

/** Explicit engineering allowance for the height sampler, NOT whole-world GPU certification. */
export function fineReliefLodSamplingBudget(render, { latitudeErrorDeg, longitudeErrorDeg } = {}) {
  const data = ownedViews.get(render);
  if (!data) throw TypeError('Owned fine render LOD required');
  if (![latitudeErrorDeg, longitudeErrorDeg].every(n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1)) {
    throw RangeError('Explicit geographic coordinate errors in degrees required');
  }
  const last = data.samplingBudget;
  if (last && last.latitudeErrorDeg === latitudeErrorDeg && last.longitudeErrorDeg === longitudeErrorDeg) return last;
  const bounds = fineReliefLodTraceBounds(render), unit = 2 ** -23;
  const gamma = count => count * unit / (1 - count * unit);
  // Deliberately broad engineering allowances; coverage of all permitted backend errors is unproven.
  // WGSL reassociation is permitted: this profile is not a universal compiler proof.
  const coordinateLatitudeErrorDeg = latitudeErrorDeg + gamma(32) * 180;
  const coordinateLongitudeErrorDeg = longitudeErrorDeg + gamma(32) * 720;
  const coordinateHeightErrorM = bounds.tangentSlopeUpperBound * bounds.minimumRadiusM
    * ((coordinateLatitudeErrorDeg + coordinateLongitudeErrorDeg) * Math.PI / 180);
  const arithmeticHeightErrorM = gamma(64) * 4 * Math.max(1,
    Math.abs(bounds.minimumHeightM), Math.abs(bounds.maximumHeightM)) + 2 ** -126;
  const heightErrorBudgetM = (coordinateHeightErrorM + arithmeticHeightErrorM) * (1 + 256 * Number.EPSILON);
  if (!Number.isFinite(heightErrorBudgetM)) throw RangeError('Sampling error budget overflow');
  data.samplingBudget = Object.freeze({ model: 'fine-relief-lod-sampling-budget-engineering-v1',
    runtimeAdmitted: false, gpuErrorCertified: false, scope: 'normalized-f32-geographic-height-sampler',
    sourceGeneration: render.sourceGeneration, canonicalPacketSha256: render.canonicalPacketSha256,
    artifactSha256: render.artifactSha256, geography: render.geography, levelIndex: render.levelIndex,
    latitudeErrorDeg, longitudeErrorDeg, coordinateLatitudeErrorDeg, coordinateLongitudeErrorDeg,
    coordinateHeightErrorM, arithmeticHeightErrorM, heightErrorBudgetM });
  return data.samplingBudget;
}

/** Explicit preparation step: parent-aware closed-cell envelopes for an owned CPU view. */
export function fineReliefLodCellBounds(render) {
  const data = ownedViews.get(render);
  if (!data) throw TypeError('Owned fine render LOD required');
  if (data.certificate) return data.certificate;
  const { source, asset, blendRoundoffM } = data;
  const nx = asset.width - 1, ny = asset.height - 1, raw = asset.cellHeightBoundsM, rawErrors = asset.cellErrorBoundsM;
  const errors = new Float64Array(nx * ny), ranges = new Float64Array(nx * ny * 2), weights = new Float64Array(nx * ny * 2);
  const west = source.x * 5 - 180, north = 90 - source.y * 5;
  const coordinateGuard = 128 * Number.EPSILON * Math.max(1, Math.abs(west), Math.abs(west + 10), Math.abs(north));
  const axisRange = (lo, hi) => {
    lo -= coordinateGuard; hi += coordinateGuard;
    const a = fineReliefBlendWeight(lo, 5), b = fineReliefBlendWeight(hi, 5);
    return [Math.min(a, b), lo <= 9.5 && hi >= .5 ? 1 : Math.max(a, b)];
  };
  let parentQueries = 0, globalFallbacks = 0;
  for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const at = y * nx + x;
    const east0 = (x / nx * (FINE_SIZE - 1) - .5) / 60;
    const east1 = ((x + 1) / nx * (FINE_SIZE - 1) - .5) / 60;
    const south0 = (y / ny * (FINE_SIZE - 1) - .5) / 60;
    const south1 = ((y + 1) / ny * (FINE_SIZE - 1) - .5) / 60;
    const ew = axisRange(east0, east1), sw = axisRange(south0, south1);
    const w0 = ew[0] * sw[0], w1 = ew[1] * sw[1];
    weights[2 * at] = w0; weights[2 * at + 1] = w1;
    let low = raw[2 * at], high = raw[2 * at + 1];
    if (w0 < 1) {
      const parent = globalReliefHeightRange(source.base, { south: north - south1, north: north - south0,
        west: west + east0, longitudeSpan: east1 - east0 });
      parentQueries++; if (parent.scope === 'global-fallback') globalFallbacks++;
      low = Math.min(parent.minimum + (low - parent.minimum) * w0,
        parent.minimum + (low - parent.minimum) * w1);
      high = Math.max(parent.maximum + (high - parent.maximum) * w0,
        parent.maximum + (high - parent.maximum) * w1);
    }
    ranges[2 * at] = low - blendRoundoffM; ranges[2 * at + 1] = high + blendRoundoffM;
    errors[at] = asset.levelIndex && w1 ? rawErrors[at] * w1 + blendRoundoffM : 0;
  }
  const certificate = Object.freeze({ model: 'fine-relief-cell-envelopes-f64-v1', runtimeAdmitted: false,
    sourceGeneration: render.sourceGeneration, canonicalPacketSha256: render.canonicalPacketSha256,
    width: asset.width, height: asset.height, levelIndex: asset.levelIndex, parentQueries, globalFallbacks,
    coordinateGuardDeg: coordinateGuard, blendRoundoffM,
    get cellErrorBoundsM() { return errors.slice(); }, get cellHeightBoundsM() { return ranges.slice(); },
    get cellWeightBounds() { return weights.slice(); } });
  data.certificate = certificate;
  return certificate;
}

import { fineReliefBlendWeight, fineReliefSourceSnapshot, FINE_SIZE } from './fine-relief.mjs';
import { isOwnedReliefLodAsset } from './relief-lod-asset.mjs';
import { sampleReliefLod } from './relief-lod-pyramid.mjs';
import { isOwnedGlobalRelief } from './global-relief.mjs';

const wrap = value => ((value % 360) + 360) % 360;
const hex = bytes => [...bytes].map(n => n.toString(16).padStart(2, '0')).join('');
const preparedSources = new WeakMap();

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
    return { ...metadata, generation, canonicalPacketSha256 };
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
  return Object.freeze({ model: 'fine-relief-render-lod-cpu-v1', runtimeAdmitted: false,
    sourceGeneration: generation, canonicalPacketSha256, artifactSha256: asset.artifactSha256, levelIndex: asset.levelIndex,
    geography: Object.freeze({ x: source.x, y: source.y, radius: source.radius, verticalCrs: 3855 }),
    detail: canonical.detail, blendRoundoffM, sampleHeight: (lat, lon) => evaluate(lat, lon, false),
    sampleHeightWithBound: (lat, lon) => evaluate(lat, lon, true) });
}

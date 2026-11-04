import { buildReliefLodPyramid } from './relief-lod-pyramid.mjs';

const MAGIC = 0x444f4c41, HEADER = 256, MAX_BYTES = 32 * 1024 * 1024;
const owned = new WeakMap();
const hex = bytes => [...bytes].map(n => n.toString(16).padStart(2, '0')).join('');
const digest = async bytes => hex(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes)));
const hashOk = value => typeof value === 'string' && /^[a-f\d]{64}$/.test(value);
const finite = value => typeof value === 'number' && Number.isFinite(value);

function floats(values, size = 4) {
  const bytes = new Uint8Array(values.length * size), view = new DataView(bytes.buffer);
  values.forEach((n, i) => size === 4 ? view.setFloat32(i * size, n, true) : view.setFloat64(i * size, n, true));
  return bytes;
}

/** Offline source-owned producer; SHA binds exact bytes, not a GPU error proof. */
export async function createReliefLodAsset(source, { levelIndex = 0 } = {}) {
  if (!Number.isInteger(levelIndex) || levelIndex < 0 || levelIndex > 15) throw RangeError('LOD asset level');
  const snapshot = { width: source?.width, height: source?.height, heights: source?.heights?.slice() };
  const levels = buildReliefLodPyramid(snapshot, { maxLevels: levelIndex + 1 });
  const level = levels[levelIndex];
  if (!level) throw RangeError('LOD asset level exceeds pyramid');
  const heightBytes = floats(level.heights), errorBytes = floats(level.cellErrorBoundsM, 8);
  const rangeBytes = floats(level.cellHeightBoundsM, 8);
  const errorOffset = Math.ceil((HEADER + heightBytes.length) / 8) * 8;
  const rangeOffset = errorOffset + errorBytes.length;
  const bytes = new Uint8Array(rangeOffset + rangeBytes.length), view = new DataView(bytes.buffer);
  const sourceGeneration = await digest(floats(snapshot.heights));
  const fields = [MAGIC, 1, HEADER, 1, snapshot.width, snapshot.height, level.width, level.height,
    levelIndex, HEADER, heightBytes.length / 4, errorOffset, errorBytes.length / 8,
    rangeOffset, rangeBytes.length / 8, bytes.length];
  fields.forEach((n, i) => view.setUint32(i * 4, n, true));
  bytes.set(Uint8Array.from(sourceGeneration.match(/../g).map(n => parseInt(n, 16))), 64);
  [level.errorBoundM, level.measuredResidualM, level.roundoffMarginM,
    level.boundaryErrorBoundM, level.heightBoundsPaddingM].forEach((n, i) => view.setFloat64(128 + i * 8, n, true));
  bytes.set(heightBytes, HEADER); bytes.set(errorBytes, errorOffset); bytes.set(rangeBytes, rangeOffset);
  const artifactSha256 = await digest(bytes);
  return Object.freeze({ sourceGeneration, artifactSha256, get bytes() { return bytes.slice(); } });
}

/** Expected hashes must come from trusted provenance, not from the downloaded asset itself. */
export async function decodeReliefLodAsset(input, { artifactSha256, sourceGeneration } = {}) {
  if (!(input instanceof Uint8Array) || input.length < HEADER || input.length > MAX_BYTES
    || !hashOk(artifactSha256) || !hashOk(sourceGeneration)) throw TypeError('LOD asset bytes/trusted hashes required');
  // Snapshot before the first await: the caller cannot race verification against parsing.
  const bytes = new Uint8Array(input);
  if (await digest(bytes) !== artifactSha256) throw Error('LOD asset integrity');
  const view = new DataView(bytes.buffer), words = Array.from({ length: 16 }, (_, i) => view.getUint32(i * 4, true));
  const [magic, version, header, model, sw, sh, width, height, index, heightOffset,
    count, errorOffset, cells, rangeOffset, ranges, byteLength] = words;
  if (magic !== MAGIC || version !== 1 || header !== HEADER || model !== 1
    || hex(bytes.subarray(64, 96)) !== sourceGeneration || byteLength !== bytes.length
    || ![sw, sh].every(n => n >= 2 && n <= 1025) || index > 15) throw Error('LOD asset header/generation');
  let w = sw, h = sh;
  for (let i = 0; i < index; i++) {
    if (w === 2 && h === 2) throw Error('LOD asset exhausted level');
    w = Math.ceil((w - 1) / 2) + 1; h = Math.ceil((h - 1) / 2) + 1;
  }
  if (width !== w || height !== h || count !== w * h || heightOffset !== HEADER
    || cells !== (w - 1) * (h - 1) || ranges !== 2 * cells
    || errorOffset !== Math.ceil((HEADER + count * 4) / 8) * 8
    || rangeOffset !== errorOffset + cells * 8 || byteLength !== rangeOffset + ranges * 8) throw Error('LOD asset layout');
  for (const [start, end] of [[96, 128], [168, HEADER], [HEADER + count * 4, errorOffset]]) {
    for (let i = start; i < end; i++) if (bytes[i]) throw Error('LOD asset reserved bytes');
  }
  const stats = Array.from({ length: 5 }, (_, i) => view.getFloat64(128 + i * 8, true));
  const [errorBoundM, measuredResidualM, roundoffMarginM, boundaryErrorBoundM, heightBoundsPaddingM] = stats;
  if (!stats.every(n => finite(n) && n >= 0) || heightBoundsPaddingM <= 0
    || measuredResidualM + roundoffMarginM > errorBoundM || boundaryErrorBoundM > errorBoundM
    || (!index && stats.slice(0, 4).some(n => n !== 0))) throw Error('LOD asset statistics');
  const heights = Float32Array.from({ length: count }, (_, i) => view.getFloat32(HEADER + i * 4, true));
  const errors = Float64Array.from({ length: cells }, (_, i) => view.getFloat64(errorOffset + i * 8, true));
  const bounds = Float64Array.from({ length: ranges }, (_, i) => view.getFloat64(rangeOffset + i * 8, true));
  if (!heights.every(finite) || !bounds.every(finite)
    || !errors.every(n => finite(n) && n >= roundoffMarginM && n <= errorBoundM)) throw Error('LOD asset nonfinite bounds');
  if (!index && await digest(bytes.subarray(HEADER, HEADER + count * 4)) !== sourceGeneration) {
    throw Error('LOD asset original source identity');
  }
  for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) {
    const at = y * (w - 1) + x, low = bounds[2 * at], high = bounds[2 * at + 1];
    if (low > high || [heights[y * w + x], heights[y * w + x + 1],
      heights[(y + 1) * w + x], heights[(y + 1) * w + x + 1]].some(n => n < low || n > high)) {
      throw Error('LOD asset height envelope');
    }
  }
  const asset = Object.freeze({ model: 'bilinear-f64-normalized-v1', samplerAbi: 'air-lod-normalized-f32-v1',
    runtimeAdmitted: false,
    width, height, sourceWidth: sw, sourceHeight: sh, levelIndex: index, sourceGeneration, artifactSha256,
    errorBoundM, measuredResidualM, roundoffMarginM, boundaryErrorBoundM, heightBoundsPaddingM,
    get heights() { return heights.slice(); }, get cellErrorBoundsM() { return errors.slice(); },
    get cellHeightBoundsM() { return bounds.slice(); } });
  owned.set(asset, { heights, generation: bytes.slice(64, 96) });
  return asset;
}

/** Only verified owned assets can emit this new ABI; it is NOT a binding18 packet. */
export function createReliefLodGpuPacket(asset) {
  const data = owned.get(asset);
  if (!data) throw TypeError('Verified owned LOD asset required');
  const bytes = new Uint8Array(64 + data.heights.length * 4), view = new DataView(bytes.buffer);
  [MAGIC, 1, asset.width, asset.height, 16, data.heights.length, asset.levelIndex, 1]
    .forEach((n, i) => view.setUint32(i * 4, n, true));
  bytes.set(data.generation, 32); bytes.set(floats(data.heights), 64);
  return bytes;
}

export const isOwnedReliefLodAsset = asset => owned.has(asset);

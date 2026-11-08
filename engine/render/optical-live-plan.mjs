const MAX_PIXELS = 4 * 1024 ** 2;
const MAX_RECORD_BYTES = 32 * 1024 ** 2;
const MAX_TILES = 4096;
const allowed = ['width', 'height', 'capacity', 'features', 'maxBytes', 'maxInFlightFrames', 'storageAlignment', 'sparseSamples'];
function integer(value, min, max, name) {
  if (!Number.isSafeInteger(value) || value < min || value > max) throw RangeError(`Invalid optical ${name}`);
  return value;
}

/** Single-view nominal payload admission, not driver VRAM or scene ownership.
 * No allocations, resolution reduction, GPU execution or performance admission.
 * The single continuation slot is reused in queue order for each spatial tile. */
export function planOpticalLiveView(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || Reflect.ownKeys(options).some(k => !allowed.includes(k))) throw TypeError('Optical live view options required');
  const { width, height, capacity = [64, 64], features, maxBytes = 128 * 1024 ** 2,
    maxInFlightFrames = 3, storageAlignment = 256, sparseSamples = false } = options;
  if (typeof sparseSamples !== 'boolean') throw TypeError('Explicit sparse optical sampling policy required');
  integer(width, 1, 16384, 'width'); integer(height, 1, 16384, 'height');
  const pixels = width * height;
  if (pixels > MAX_PIXELS) throw RangeError('Optical view exceeds 4M pixels');
  if (!Array.isArray(capacity) || capacity.length !== 2 || ![0, 1].every(i => Object.hasOwn(capacity, i)))
    throw TypeError('Optical capacity must be a dense two-element array');
  const cw = integer(capacity[0], 1, 128, 'capacity width'), ch = integer(capacity[1], 1, 128, 'capacity height');
  if (!features || typeof features !== 'object' || Array.isArray(features) || Reflect.ownKeys(features).length !== 2
    || !['reflections', 'glossy'].every(k => Object.hasOwn(features, k)))
    throw TypeError('Explicit reflections/glossy booleans required');
  const { reflections, glossy } = features;
  if (typeof reflections !== 'boolean' || typeof glossy !== 'boolean') throw TypeError('Explicit reflections/glossy booleans required');
  integer(maxBytes, 1, 2 * 1024 ** 3, 'byte budget');
  integer(maxInFlightFrames, 1, 8, 'in-flight limit');
  integer(storageAlignment, 4, 4096, 'storage alignment');
  if ((storageAlignment & (storageAlignment - 1)) !== 0) throw RangeError('Optical storage alignment must be a power of two');
  const columns = Math.ceil(width / cw), rows = Math.ceil(height / ch), tileCount = columns * rows;
  if (tileCount > MAX_TILES) throw RangeError('Optical tile count exceeds 4096');
  const recordStride = 16 + (reflections ? 384 : 0) + (reflections && glossy ? 1120 : 0);
  const aligned = bytes => Math.ceil(bytes / storageAlignment) * storageAlignment;
  const recordRoleBytes = Object.freeze({ direct: aligned(cw * ch * 16),
    specular: reflections ? aligned(cw * ch * 384) : 0,
    glossy: reflections && glossy ? aligned(cw * ch * 1120) : 0 });
  const recordBytes = recordRoleBytes.direct + recordRoleBytes.specular + recordRoleBytes.glossy;
  if (recordBytes > MAX_RECORD_BYTES) throw RangeError('Optical continuation capacity exceeds 32MiB');
  // Central guide/normal pairs belong to the live graph; the temporal owner
  // borrows them instead of allocating another identical pair of each.
  const fullViewBytes = 132 * pixels, temporalBytes = 48 * pixels;
  const tileMaskWords = Math.ceil(width / 8) * Math.ceil(height / 8), tileMaskBytes = tileMaskWords * 4;
  const demandBytes = tileMaskBytes * (sparseSamples ? 2 : 1);
  const reactiveStepCount = Math.ceil(Math.log2(width)) + Math.ceil(Math.log2(height)), reactiveStepBytes = reactiveStepCount * 32;
  const perInFlightBytes = 80 + tileMaskBytes + reactiveStepBytes, inFlightBytes = perInFlightBytes * maxInFlightFrames;
  const staticTileBytes = 16 * (tileCount + 1);
  const totalBytes = fullViewBytes + temporalBytes + recordBytes + demandBytes + inFlightBytes + staticTileBytes;
  // Admit before creating tile arrays, including the unused edge-slot capacity.
  if (totalBytes > maxBytes) throw RangeError('Optical nominal payload exceeds byte budget; no implicit resolution reduction');
  const tiles = [];
  for (let y = 0; y < height; y += ch) for (let x = 0; x < width; x += cw)
    tiles.push(Object.freeze([x, y, Math.min(cw, width - x), Math.min(ch, height - y)]));
  return Object.freeze({ width, height, size: Object.freeze([width, height]), capacity: Object.freeze([cw, ch]),
    features: Object.freeze({ reflections, glossy }), tiles: Object.freeze(tiles),
    centralTile: Object.freeze([0, 0, width, height]), tileCount, recordStride, recordBytes, recordRoleBytes, storageAlignment,
    fullViewBytes, temporalBytes, tileMaskWords, tileMaskBytes, demandBytes, reactiveStepCount, reactiveStepBytes, perInFlightBytes, inFlightBytes, staticTileBytes,
    totalBytes, maxBytes, maxInFlightFrames, continuationSlots: 1,
    nominalPayloadOnly: true, borrowedSceneResourcesIncluded: false,
    ordinaryAccepted: false, performanceAccepted: false });
}

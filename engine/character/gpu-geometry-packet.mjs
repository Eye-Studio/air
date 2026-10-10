/**
 * Platform-neutral optional GPU geometry packing core (raster48B + refit20N).
 * Inputs: current/previous posed32B, immutable UV+compact remap, support output.
 * Outputs are NOT actor-model-transformed. Host/RHI wiring is out of scope.
 */

import { requireCharacterPoseEpoch } from './pose-epoch.mjs';

export const CHARACTER_GPU_GEOMETRY_UNIFORM_U32 = 8;
export const CHARACTER_GPU_GEOMETRY_UNIFORM_BYTES = 32;
export const CHARACTER_GPU_GEOMETRY_WORKGROUP_SIZE = 64;
export const CHARACTER_GPU_GEOMETRY_MAX_VERTICES = 131072;
export const CHARACTER_GPU_GEOMETRY_POSED_STRIDE_FLOATS = 8;
export const CHARACTER_GPU_GEOMETRY_POSED_STRIDE_BYTES = 32;
export const CHARACTER_GPU_GEOMETRY_RASTER_STRIDE_FLOATS = 12;
export const CHARACTER_GPU_GEOMETRY_RASTER_STRIDE_BYTES = 48;
export const CHARACTER_GPU_GEOMETRY_REFIT_FLOATS_PER_VERTEX = 5;
export const CHARACTER_GPU_GEOMETRY_REFIT_BYTES_PER_VERTEX = 20;
export const CHARACTER_GPU_GEOMETRY_METADATA_STRIDE_U32 = 4;
export const CHARACTER_GPU_GEOMETRY_METADATA_STRIDE_BYTES = 16;
export const CHARACTER_GPU_GEOMETRY_SUPPORT_FINAL_VEC4 = 6;
export const CHARACTER_GPU_GEOMETRY_ADMISSION_WORDS = 4;
export const CHARACTER_GPU_GEOMETRY_ADMISSION_BYTES = 16;

const ownedMetadata = new WeakSet();
const ownedParams = new WeakSet();

function requireSafeInteger(value, label) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new RangeError(`${label} must be a safe integer`);
  }
  return value;
}

function requireExactF32(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number`);
  }
  if (Math.fround(value) !== value) {
    throw new RangeError(`${label} is not f32-representable`);
  }
  return value;
}

function requirePositiveProduct(a, b, label) {
  const product = a * b;
  if (!Number.isSafeInteger(product) || product < 0) {
    throw new RangeError(`${label} overflows safe integer range`);
  }
  return product;
}

/** Dispatch invocation count = max(fullCount, compactCount). */
export function characterGpuGeometryDispatchCount(fullCount, compactCount) {
  const full = requireSafeInteger(fullCount, 'fullCount');
  const compact = requireSafeInteger(compactCount, 'compactCount');
  if (full <= 0 || compact <= 0) {
    throw new RangeError('fullCount and compactCount must be positive');
  }
  return full >= compact ? full : compact;
}

export function characterGpuGeometryPackGroupCount(fullCount, compactCount) {
  const n = characterGpuGeometryDispatchCount(fullCount, compactCount);
  return Math.ceil(n / CHARACTER_GPU_GEOMETRY_WORKGROUP_SIZE);
}

export function characterGpuGeometryRasterFloatCount(compactCount) {
  const n = requireSafeInteger(compactCount, 'compactCount');
  if (n <= 0 || n > CHARACTER_GPU_GEOMETRY_MAX_VERTICES) {
    throw new RangeError(`compactCount out of range 1..${CHARACTER_GPU_GEOMETRY_MAX_VERTICES}`);
  }
  return requirePositiveProduct(n, CHARACTER_GPU_GEOMETRY_RASTER_STRIDE_FLOATS, 'raster float count');
}

export function characterGpuGeometryRasterByteLength(compactCount) {
  return characterGpuGeometryRasterFloatCount(compactCount) * 4;
}

export function characterGpuGeometryRefitFloatCount(fullCount) {
  const n = requireSafeInteger(fullCount, 'fullCount');
  if (n <= 0 || n > CHARACTER_GPU_GEOMETRY_MAX_VERTICES) {
    throw new RangeError(`fullCount out of range 1..${CHARACTER_GPU_GEOMETRY_MAX_VERTICES}`);
  }
  return requirePositiveProduct(n, CHARACTER_GPU_GEOMETRY_REFIT_FLOATS_PER_VERTEX, 'refit float count');
}

export function characterGpuGeometryRefitByteLength(fullCount) {
  return characterGpuGeometryRefitFloatCount(fullCount) * 4;
}

export function characterGpuGeometryMetadataByteLength(sourceCapacity) {
  const n = requireSafeInteger(sourceCapacity, 'sourceCapacity');
  if (n <= 0 || n > CHARACTER_GPU_GEOMETRY_MAX_VERTICES) {
    throw new RangeError(`sourceCapacity out of range 1..${CHARACTER_GPU_GEOMETRY_MAX_VERTICES}`);
  }
  return requirePositiveProduct(n, CHARACTER_GPU_GEOMETRY_METADATA_STRIDE_BYTES, 'metadata byte length');
}

export function characterGpuGeometrySupportFloatCount(supportGroupCount) {
  const g = requireSafeInteger(supportGroupCount, 'supportGroupCount');
  if (g < 0 || g > Math.ceil(CHARACTER_GPU_GEOMETRY_MAX_VERTICES / CHARACTER_GPU_GEOMETRY_WORKGROUP_SIZE)) {
    throw new RangeError('supportGroupCount out of range');
  }
  return (g + CHARACTER_GPU_GEOMETRY_SUPPORT_FINAL_VEC4) * 4;
}

/** Host MUST seed admission as [currentEpoch, 1, 0, 0] before pack dispatch. */
export function characterGpuGeometryAdmissionSeed(currentEpoch) {
  const epoch = requireCharacterPoseEpoch(currentEpoch);
  return Uint32Array.of(epoch, 1, 0, 0);
}

/**
 * Pack immutable metadata: one vec4u per full source vertex.
 * x = compact remap when index < compactCount; yz = bitcast UV; w = 0.
 *
 * @param {{
 *   revision: number,
 *   fullCount: number,
 *   compactCount: number,
 *   sourceCapacity?: number,
 *   remaps: Uint32Array|Uint16Array|ArrayLike<number>,
 *   uvs: Float32Array,
 * }} input
 */
export function packCharacterGpuGeometryMetadata(input) {
  if (input == null || typeof input !== 'object') {
    throw new TypeError('geometry metadata input must be an object');
  }
  if (!Object.hasOwn(input, 'revision')) {
    throw new TypeError('geometry metadata requires explicit revision');
  }
  const revision = requireSafeInteger(input.revision, 'revision');
  const fullCount = requireSafeInteger(input.fullCount, 'fullCount');
  const compactCount = requireSafeInteger(input.compactCount, 'compactCount');
  if (fullCount <= 0 || fullCount > CHARACTER_GPU_GEOMETRY_MAX_VERTICES) {
    throw new RangeError(`fullCount out of range 1..${CHARACTER_GPU_GEOMETRY_MAX_VERTICES}`);
  }
  if (compactCount <= 0 || compactCount > fullCount) {
    throw new RangeError('compactCount must satisfy 1..fullCount');
  }
  const sourceCapacity = Object.hasOwn(input, 'sourceCapacity')
    ? requireSafeInteger(input.sourceCapacity, 'sourceCapacity')
    : fullCount;
  if (sourceCapacity < fullCount || sourceCapacity > CHARACTER_GPU_GEOMETRY_MAX_VERTICES) {
    throw new RangeError('sourceCapacity must satisfy fullCount..MAX_VERTICES');
  }

  const { remaps, uvs } = input;
  if (remaps == null || typeof remaps.length !== 'number') {
    throw new TypeError('remaps must be an array-like of integers');
  }
  if (remaps.length !== compactCount) {
    throw new RangeError('remaps length must equal compactCount');
  }
  if (!(uvs instanceof Float32Array) || uvs.length !== fullCount * 2) {
    throw new RangeError('uvs length must equal fullCount*2');
  }

  const words = new Uint32Array(sourceCapacity * CHARACTER_GPU_GEOMETRY_METADATA_STRIDE_U32);
  const f32Scratch = new Float32Array(1);
  const u32Scratch = new Uint32Array(f32Scratch.buffer);

  for (let i = 0; i < fullCount; i++) {
    const base = i * CHARACTER_GPU_GEOMETRY_METADATA_STRIDE_U32;
    const u = requireExactF32(uvs[i * 2], `uvs[${i * 2}]`);
    const v = requireExactF32(uvs[i * 2 + 1], `uvs[${i * 2 + 1}]`);
    f32Scratch[0] = u;
    const ubits = u32Scratch[0];
    f32Scratch[0] = v;
    const vbits = u32Scratch[0];
    let remap = 0;
    if (i < compactCount) {
      const raw = remaps[i];
      if (!Number.isFinite(raw) || !Number.isInteger(raw) || raw < 0 || raw >= fullCount) {
        throw new RangeError(`remap[${i}] out of range for fullCount`);
      }
      remap = raw;
    }
    words[base] = remap;
    words[base + 1] = ubits;
    words[base + 2] = vbits;
    words[base + 3] = 0;
  }

  const packet = Object.freeze({
    kind: 'character-gpu-geometry-metadata',
    revision,
    fullCount,
    compactCount,
    sourceCapacity,
    byteLength: sourceCapacity * CHARACTER_GPU_GEOMETRY_METADATA_STRIDE_BYTES,
    wordCount: sourceCapacity * CHARACTER_GPU_GEOMETRY_METADATA_STRIDE_U32,
    rasterFloatCount: characterGpuGeometryRasterFloatCount(compactCount),
    rasterByteLength: characterGpuGeometryRasterByteLength(compactCount),
    refitFloatCount: characterGpuGeometryRefitFloatCount(fullCount),
    refitByteLength: characterGpuGeometryRefitByteLength(fullCount),
    get storage() { return new Uint32Array(words); },
    get words() { return new Uint32Array(words); },
  });
  ownedMetadata.add(packet);
  return packet;
}

/**
 * Pack 32B geometry uniform (8×u32).
 *
 * @param {{
 *   revision: number,
 *   fullCount: number,
 *   compactCount: number,
 *   sourceCapacity: number,
 *   supportGroupCount: number,
 *   currentEpoch: number,
 *   previousEpoch: number,
 *   motionValid: boolean|number,
 *   metadataPacket?: object,
 * }} input
 */
export function packCharacterGpuGeometryParams(input) {
  if (input == null || typeof input !== 'object') {
    throw new TypeError('geometry params input must be an object');
  }
  if (!Object.hasOwn(input, 'revision')) {
    throw new TypeError('geometry params require explicit revision');
  }
  const revision = requireSafeInteger(input.revision, 'revision');
  const fullCount = requireSafeInteger(input.fullCount, 'fullCount');
  const compactCount = requireSafeInteger(input.compactCount, 'compactCount');
  const sourceCapacity = requireSafeInteger(input.sourceCapacity, 'sourceCapacity');
  const supportGroupCount = requireSafeInteger(input.supportGroupCount, 'supportGroupCount');
  const currentEpoch = requireCharacterPoseEpoch(input.currentEpoch);
  const previousEpoch = requireCharacterPoseEpoch(input.previousEpoch);

  if (fullCount <= 0 || fullCount > CHARACTER_GPU_GEOMETRY_MAX_VERTICES) {
    throw new RangeError(`fullCount out of range 1..${CHARACTER_GPU_GEOMETRY_MAX_VERTICES}`);
  }
  if (compactCount <= 0 || compactCount > fullCount) {
    throw new RangeError('compactCount must satisfy 1..fullCount');
  }
  if (sourceCapacity < fullCount || sourceCapacity > CHARACTER_GPU_GEOMETRY_MAX_VERTICES) {
    throw new RangeError('sourceCapacity must satisfy fullCount..MAX_VERTICES');
  }
  const maxGroups = Math.ceil(CHARACTER_GPU_GEOMETRY_MAX_VERTICES / CHARACTER_GPU_GEOMETRY_WORKGROUP_SIZE);
  if (supportGroupCount < 0 || supportGroupCount > maxGroups) {
    throw new RangeError('supportGroupCount out of range');
  }
  if (supportGroupCount !== Math.ceil(fullCount / CHARACTER_GPU_GEOMETRY_WORKGROUP_SIZE)) {
    throw new RangeError('supportGroupCount must equal ceil(fullCount/64)');
  }

  let motionValid;
  if (input.motionValid === true || input.motionValid === 1) motionValid = 1;
  else if (input.motionValid === false || input.motionValid === 0) motionValid = 0;
  else throw new RangeError('motionValid must be 0|1 or boolean');

  if (input.metadataPacket != null) {
    if (!ownedMetadata.has(input.metadataPacket)) {
      throw new TypeError('metadataPacket must be an owned immutable metadata packet');
    }
    if (input.metadataPacket.fullCount !== fullCount
        || input.metadataPacket.compactCount !== compactCount
        || input.metadataPacket.sourceCapacity !== sourceCapacity) {
      throw new RangeError('params counts/capacities must match owned metadata packet');
    }
  }

  // Reject output size overflows early for coordinator RHI sizing.
  characterGpuGeometryRasterFloatCount(compactCount);
  characterGpuGeometryRefitFloatCount(fullCount);
  requirePositiveProduct(sourceCapacity, CHARACTER_GPU_GEOMETRY_POSED_STRIDE_FLOATS, 'posed float capacity');

  const words = new Uint32Array(CHARACTER_GPU_GEOMETRY_UNIFORM_U32);
  words[0] = fullCount;
  words[1] = compactCount;
  words[2] = sourceCapacity;
  words[3] = supportGroupCount;
  words[4] = currentEpoch;
  words[5] = previousEpoch;
  words[6] = motionValid;
  words[7] = 0;

  const dispatchCount = characterGpuGeometryDispatchCount(fullCount, compactCount);
  const packGroupCount = characterGpuGeometryPackGroupCount(fullCount, compactCount);
  const packet = Object.freeze({
    kind: 'character-gpu-geometry-params',
    revision,
    fullCount,
    compactCount,
    sourceCapacity,
    supportGroupCount,
    currentEpoch,
    previousEpoch,
    motionValid,
    dispatchCount,
    packGroupCount,
    byteLength: CHARACTER_GPU_GEOMETRY_UNIFORM_BYTES,
    posedFloatCapacity: sourceCapacity * CHARACTER_GPU_GEOMETRY_POSED_STRIDE_FLOATS,
    posedByteLength: sourceCapacity * CHARACTER_GPU_GEOMETRY_POSED_STRIDE_BYTES,
    rasterFloatCount: characterGpuGeometryRasterFloatCount(compactCount),
    rasterByteLength: characterGpuGeometryRasterByteLength(compactCount),
    refitFloatCount: characterGpuGeometryRefitFloatCount(fullCount),
    refitByteLength: characterGpuGeometryRefitByteLength(fullCount),
    supportFloatCount: characterGpuGeometrySupportFloatCount(supportGroupCount),
    supportByteLength: characterGpuGeometrySupportFloatCount(supportGroupCount) * 4,
    admissionWords: CHARACTER_GPU_GEOMETRY_ADMISSION_WORDS,
    admissionByteLength: CHARACTER_GPU_GEOMETRY_ADMISSION_BYTES,
    get params() { return new Uint32Array(words); },
    get words() { return new Uint32Array(words); },
  });
  ownedParams.add(packet);
  return packet;
}

export function isOwnedCharacterGpuGeometryMetadata(packet) {
  return ownedMetadata.has(packet);
}

export function isOwnedCharacterGpuGeometryParams(packet) {
  return ownedParams.has(packet);
}

/**
 * Preflight for pack+finalize on the same buffers. Does not upload or encode.
 * @param {object} metadataPacket
 * @param {object} paramsPacket
 * @param {{
 *   currentFloatCapacity: number,
 *   previousFloatCapacity: number,
 *   supportFloatCapacity: number,
 *   rasterFloatCapacity: number,
 *   refitFloatCapacity: number,
 *   admissionWordCapacity?: number,
 *   maxWorkgroupsPerDimension?: number,
 * }} capacities
 */
export function validateCharacterGpuGeometryDispatch(metadataPacket, paramsPacket, capacities) {
  if (!ownedMetadata.has(metadataPacket)) {
    throw new TypeError('owned geometry metadata packet required');
  }
  if (!ownedParams.has(paramsPacket)) {
    throw new TypeError('owned geometry params packet required');
  }
  if (metadataPacket.fullCount !== paramsPacket.fullCount
      || metadataPacket.compactCount !== paramsPacket.compactCount
      || metadataPacket.sourceCapacity !== paramsPacket.sourceCapacity) {
    throw new RangeError('metadata/params packet capacities disagree');
  }
  if (capacities == null || typeof capacities !== 'object') {
    throw new TypeError('capacity object required');
  }

  const needPosed = paramsPacket.posedFloatCapacity;
  const currentCap = requireSafeInteger(capacities.currentFloatCapacity, 'currentFloatCapacity');
  const previousCap = requireSafeInteger(capacities.previousFloatCapacity, 'previousFloatCapacity');
  if (currentCap < needPosed) {
    throw new RangeError('current posed capacity insufficient for sourceCapacity');
  }
  if (paramsPacket.motionValid === 1 && previousCap < needPosed) {
    throw new RangeError('previous posed capacity insufficient for sourceCapacity');
  }
  if (paramsPacket.motionValid === 0 && previousCap < 0) {
    throw new RangeError('previousFloatCapacity must be a non-negative safe integer');
  }

  const supportCap = requireSafeInteger(capacities.supportFloatCapacity, 'supportFloatCapacity');
  if (supportCap < paramsPacket.supportFloatCount) {
    throw new RangeError('support capacity insufficient for groupCount+final');
  }
  const rasterCap = requireSafeInteger(capacities.rasterFloatCapacity, 'rasterFloatCapacity');
  if (rasterCap < paramsPacket.rasterFloatCount) {
    throw new RangeError('raster capacity insufficient for compactCount');
  }
  const refitCap = requireSafeInteger(capacities.refitFloatCapacity, 'refitFloatCapacity');
  if (refitCap < paramsPacket.refitFloatCount) {
    throw new RangeError('refit capacity insufficient for fullCount');
  }
  const admissionCap = Object.hasOwn(capacities, 'admissionWordCapacity')
    ? requireSafeInteger(capacities.admissionWordCapacity, 'admissionWordCapacity')
    : CHARACTER_GPU_GEOMETRY_ADMISSION_WORDS;
  if (admissionCap < CHARACTER_GPU_GEOMETRY_ADMISSION_WORDS) {
    throw new RangeError('admission capacity requires 4 words');
  }

  if (Object.hasOwn(capacities, 'maxWorkgroupsPerDimension')) {
    const maxDim = requireSafeInteger(capacities.maxWorkgroupsPerDimension, 'maxWorkgroupsPerDimension');
    if (maxDim < 1) throw new RangeError('maxWorkgroupsPerDimension must be positive');
    if (paramsPacket.packGroupCount > maxDim) {
      throw new RangeError('geometry pack dispatch exceeds adapter workgroup limit');
    }
  }
  return true;
}

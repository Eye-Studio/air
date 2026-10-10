/**
 * Platform-neutral GPU skinning packet packer.
 * Semantic oracle: engine/character/skinning.mjs skinVertices.
 * Host/RHI integration is out of scope for this module.
 */

import { SKIN_WEIGHT_THRESHOLD } from './skinning.mjs';
import { requireCharacterPoseEpoch } from './pose-epoch.mjs';

function thresholdCeilF32(value) {
  if (!Number.isFinite(value) || value < 0 || value > 3.4028234663852886e38) {
    throw new RangeError('weightThreshold must be finite, non-negative and within f32 range');
  }
  const floats = new Float32Array([value]);
  if (floats[0] < value) new Uint32Array(floats.buffer)[0]++;
  return floats[0];
}

// Preserve the CPU active set when comparing f32 weights with a double threshold.
export const CHARACTER_GPU_SKIN_WEIGHT_THRESHOLD = thresholdCeilF32(SKIN_WEIGHT_THRESHOLD);
export const CHARACTER_GPU_SKIN_STATIC_STRIDE_FLOATS = 16;
export const CHARACTER_GPU_SKIN_STATIC_STRIDE_BYTES = 64;
export const CHARACTER_GPU_SKIN_POSED_STRIDE_FLOATS = 8;
export const CHARACTER_GPU_SKIN_POSED_STRIDE_BYTES = 32;
export const CHARACTER_GPU_SKIN_FRAME_FLOATS = 40;
export const CHARACTER_GPU_SKIN_FRAME_BYTES = 160;
export const CHARACTER_GPU_SKIN_WORKGROUP_SIZE = 64;
export const CHARACTER_GPU_SKIN_MAX_VERTICES = 131072;
export const CHARACTER_GPU_SKIN_MAX_BONES = 512;

const ownedStatic = new WeakSet();
const ownedFrame = new WeakSet();
const staticMetadata = new WeakMap();
const frameMetadata = new WeakMap();

function validateArithmetic(staticPacket, framePacket, matrices) {
  const data = staticMetadata.get(staticPacket);
  for (let b = framePacket.boneCount; b < data.boneWeights.length; b++) {
    if (data.boneWeights[b] >= framePacket.weightThreshold) {
      throw new RangeError('active skin index exceeds boneCount');
    }
  }
  const bound = (m, x, point, offset = 0) => {
    let result = 0;
    for (let row = 0; row < 3; row++) {
      result = Math.max(result, x * (Math.abs(m[offset + row])
        + Math.abs(m[offset + 4 + row]) + Math.abs(m[offset + 8 + row]))
        + (point ? Math.abs(m[offset + 12 + row]) : 0));
    }
    if (!Number.isFinite(result) || result > 3.4028234663852886e38 / 64) {
      throw new RangeError('skinning arithmetic exceeds safe f32 budget');
    }
    return result;
  };
  let p = 0, n = 0;
  for (let b = 0; b < framePacket.boneCount; b++) {
    p = Math.max(p, bound(matrices.bones, data.position, true, b * 16));
    n = Math.max(n, bound(matrices.bones, data.normal, false, b * 16));
  }
  p *= data.weightSum;
  n *= data.weightSum;
  if (!Number.isFinite(p) || !Number.isFinite(n)
      || Math.max(p, n) > 3.4028234663852886e38 / 64) {
    throw new RangeError('skinning arithmetic exceeds safe f32 budget');
  }
  p = bound(matrices.inverse, p, true);
  n = bound(matrices.inverse, n, false);
  bound(matrices.world, p, true);
  bound(matrices.world, n, false);
}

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

function requireAffineMat4(m, label) {
  if (!(m instanceof Float32Array) && !Array.isArray(m)) {
    throw new TypeError(`${label} must be a float array of length 16`);
  }
  if (m.length !== 16) throw new RangeError(`${label} must have length 16`);
  for (let i = 0; i < 16; i++) requireExactF32(m[i], `${label}[${i}]`);
  if (m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1) {
    throw new RangeError(`${label} must be affine (column-major last row 0,0,0,1)`);
  }
}

function copyMat4(dst, src, offset = 0) {
  for (let i = 0; i < 16; i++) dst[offset + i] = Math.fround(src[i]);
}

/**
 * Pack immutable bind-space static vertices once from prepareBindSkinData output.
 * Caller supplies an explicit revision; mutable source identity is never ownership.
 *
 * @param {{
 *   vertexCount: number,
 *   bindPositions: Float32Array,
 *   bindNormals: Float32Array,
 *   skinIndices: Uint16Array|Uint32Array|Float32Array,
 *   skinWeights: Float32Array,
 * }} skinData
 * @param {{ revision: number, boneCapacity: number, vertexCapacity?: number }} options
 */
export function packCharacterGpuSkinStatic(skinData, options) {
  if (skinData == null || typeof skinData !== 'object') {
    throw new TypeError('skinData must be an object');
  }
  if (options == null || typeof options !== 'object') {
    throw new TypeError('options must be an object');
  }
  if (!Object.hasOwn(options, 'revision')) {
    throw new TypeError('static packet requires explicit revision');
  }
  const revision = requireSafeInteger(options.revision, 'revision');
  const boneCapacity = requireSafeInteger(options.boneCapacity, 'boneCapacity');
  if (boneCapacity <= 0 || boneCapacity > CHARACTER_GPU_SKIN_MAX_BONES) {
    throw new RangeError(`boneCapacity out of range 1..${CHARACTER_GPU_SKIN_MAX_BONES}`);
  }

  const vertexCount = requireSafeInteger(skinData.vertexCount, 'vertexCount');
  if (vertexCount <= 0 || vertexCount > CHARACTER_GPU_SKIN_MAX_VERTICES) {
    throw new RangeError(`vertexCount out of range 1..${CHARACTER_GPU_SKIN_MAX_VERTICES}`);
  }
  const vertexCapacity = Object.hasOwn(options, 'vertexCapacity')
    ? requireSafeInteger(options.vertexCapacity, 'vertexCapacity')
    : vertexCount;
  if (vertexCapacity < vertexCount || vertexCapacity > CHARACTER_GPU_SKIN_MAX_VERTICES) {
    throw new RangeError('vertexCapacity must satisfy vertexCount..MAX_VERTICES');
  }

  const {
    bindPositions,
    bindNormals,
    skinIndices,
    skinWeights,
  } = skinData;
  if (!(bindPositions instanceof Float32Array) || bindPositions.length !== vertexCount * 3) {
    throw new RangeError('bindPositions length must equal vertexCount*3');
  }
  if (!(bindNormals instanceof Float32Array) || bindNormals.length !== vertexCount * 3) {
    throw new RangeError('bindNormals length must equal vertexCount*3');
  }
  if (
    !(skinIndices instanceof Uint16Array)
    && !(skinIndices instanceof Uint32Array)
    && !(skinIndices instanceof Float32Array)
  ) {
    throw new TypeError('skinIndices must be a typed array');
  }
  if (skinIndices.length !== vertexCount * 4) {
    throw new RangeError('skinIndices length must equal vertexCount*4');
  }
  if (!(skinWeights instanceof Float32Array) || skinWeights.length !== vertexCount * 4) {
    throw new RangeError('skinWeights length must equal vertexCount*4');
  }

  const floats = new Float32Array(vertexCapacity * CHARACTER_GPU_SKIN_STATIC_STRIDE_FLOATS);
  const words = new Uint32Array(floats.buffer);
  const metadata = { position: 0, normal: 0, weightSum: 0,
    boneWeights: new Float64Array(boneCapacity).fill(-Infinity) };

  for (let i = 0; i < vertexCount; i++) {
    const o = i * 3;
    const s = i * 4;
    const base = i * CHARACTER_GPU_SKIN_STATIC_STRIDE_FLOATS;
    const px = requireExactF32(bindPositions[o], `bindPositions[${o}]`);
    const py = requireExactF32(bindPositions[o + 1], `bindPositions[${o + 1}]`);
    const pz = requireExactF32(bindPositions[o + 2], `bindPositions[${o + 2}]`);
    const nx = requireExactF32(bindNormals[o], `bindNormals[${o}]`);
    const ny = requireExactF32(bindNormals[o + 1], `bindNormals[${o + 1}]`);
    const nz = requireExactF32(bindNormals[o + 2], `bindNormals[${o + 2}]`);
    metadata.position = Math.max(metadata.position, Math.abs(px), Math.abs(py), Math.abs(pz));
    metadata.normal = Math.max(metadata.normal, Math.abs(nx), Math.abs(ny), Math.abs(nz));
    let weightSum = 0;
    floats[base] = px;
    floats[base + 1] = py;
    floats[base + 2] = pz;
    floats[base + 3] = 0;
    floats[base + 4] = nx;
    floats[base + 5] = ny;
    floats[base + 6] = nz;
    floats[base + 7] = 0;
    for (let j = 0; j < 4; j++) {
      const w = requireExactF32(skinWeights[s + j], `skinWeights[${s + j}]`);
      floats[base + 8 + j] = w;
      const idx = skinIndices[s + j];
      if (!Number.isFinite(idx) || !Number.isInteger(idx) || idx < 0 || idx >= boneCapacity) {
        throw new RangeError(`skin index ${idx} out of range for boneCapacity ${boneCapacity}`);
      }
      words[base + 12 + j] = idx;
      metadata.boneWeights[idx] = Math.max(metadata.boneWeights[idx], w);
      weightSum += Math.max(0, w);
    }
    metadata.weightSum = Math.max(metadata.weightSum, weightSum);
  }

  const packet = Object.freeze({
    kind: 'character-gpu-skin-static',
    revision,
    vertexCount,
    vertexCapacity,
    boneCapacity,
    byteLength: vertexCapacity * CHARACTER_GPU_SKIN_STATIC_STRIDE_BYTES,
    get storage() { return new Float32Array(floats); },
    get words() { return new Uint32Array(words); },
  });
  ownedStatic.add(packet);
  staticMetadata.set(packet, metadata);
  return packet;
}

/**
 * Pack per-frame bone matrices + bindInverse + matrixWorld + counts.
 * Transforms must be local/model (or camera-relative), never planet-scale floats.
 *
 * @param {{
 *   revision: number,
 *   boneMatrices: Float32Array|ArrayLike<number>,
 *   bindMatrixInverse: Float32Array|ArrayLike<number>,
 *   matrixWorld: Float32Array|ArrayLike<number>,
 *   vertexCount: number,
 *   boneCount: number,
 *   vertexCapacity: number,
 *   boneCapacity: number,
 *   weightThreshold?: number,
 *   staticPacket?: object,
 * }} input
 */
export function packCharacterGpuSkinFrame(input) {
  if (input == null || typeof input !== 'object') {
    throw new TypeError('frame input must be an object');
  }
  if (!Object.hasOwn(input, 'revision')) {
    throw new TypeError('frame packet requires explicit revision');
  }
  const revision = requireSafeInteger(input.revision, 'revision');
  const poseEpoch = requireCharacterPoseEpoch(input.poseEpoch ?? 0);
  const vertexCount = requireSafeInteger(input.vertexCount, 'vertexCount');
  const boneCount = requireSafeInteger(input.boneCount, 'boneCount');
  const vertexCapacity = requireSafeInteger(input.vertexCapacity, 'vertexCapacity');
  const boneCapacity = requireSafeInteger(input.boneCapacity, 'boneCapacity');
  const weightThreshold = Object.hasOwn(input, 'weightThreshold')
    ? thresholdCeilF32(input.weightThreshold)
    : CHARACTER_GPU_SKIN_WEIGHT_THRESHOLD;

  if (vertexCount <= 0 || vertexCount > CHARACTER_GPU_SKIN_MAX_VERTICES) {
    throw new RangeError(`vertexCount out of range 1..${CHARACTER_GPU_SKIN_MAX_VERTICES}`);
  }
  if (boneCount <= 0 || boneCount > CHARACTER_GPU_SKIN_MAX_BONES) {
    throw new RangeError(`boneCount out of range 1..${CHARACTER_GPU_SKIN_MAX_BONES}`);
  }
  if (vertexCapacity < vertexCount || vertexCapacity > CHARACTER_GPU_SKIN_MAX_VERTICES) {
    throw new RangeError('vertexCapacity must satisfy vertexCount..MAX_VERTICES');
  }
  if (boneCapacity < boneCount || boneCapacity > CHARACTER_GPU_SKIN_MAX_BONES) {
    throw new RangeError('boneCapacity must satisfy boneCount..MAX_BONES');
  }
  if (!(weightThreshold >= 0)) {
    throw new RangeError('weightThreshold must be non-negative');
  }

  if (input.staticPacket != null) {
    if (!ownedStatic.has(input.staticPacket)) {
      throw new TypeError('staticPacket must be an owned immutable static packet');
    }
    if (input.staticPacket.vertexCount !== vertexCount
        || input.staticPacket.vertexCapacity !== vertexCapacity
        || input.staticPacket.boneCapacity !== boneCapacity) {
      throw new RangeError('frame counts/capacities must match owned static packet');
    }
  }

  requireAffineMat4(input.bindMatrixInverse, 'bindMatrixInverse');
  requireAffineMat4(input.matrixWorld, 'matrixWorld');

  const { boneMatrices } = input;
  if (boneMatrices == null || typeof boneMatrices.length !== 'number') {
    throw new TypeError('boneMatrices must be an array-like of floats');
  }
  if (boneMatrices.length < boneCount * 16) {
    throw new RangeError('boneMatrices length must cover boneCount*16');
  }
  if (boneMatrices.length > boneCapacity * 16) {
    throw new RangeError('boneMatrices length exceeds boneCapacity*16');
  }

  const bones = new Float32Array(boneCapacity * 16);
  for (let b = 0; b < boneCount; b++) {
    const base = b * 16;
    const slice = boneMatrices instanceof Float32Array
      ? boneMatrices.subarray(base, base + 16)
      : Array.prototype.slice.call(boneMatrices, base, base + 16);
    requireAffineMat4(slice, `boneMatrices[${b}]`);
    copyMat4(bones, slice, base);
  }

  const frame = new Float32Array(CHARACTER_GPU_SKIN_FRAME_FLOATS);
  const frameWords = new Uint32Array(frame.buffer);
  copyMat4(frame, input.bindMatrixInverse, 0);
  copyMat4(frame, input.matrixWorld, 16);
  frameWords[32] = vertexCount;
  frameWords[33] = boneCount;
  frameWords[34] = vertexCapacity;
  frameWords[35] = boneCapacity;
  frame[36] = weightThreshold;
  frame[37] = poseEpoch;
  frame[38] = 0;
  frame[39] = 0;

  const packet = Object.freeze({
    kind: 'character-gpu-skin-frame',
    poseEpoch,
    revision,
    vertexCount,
    boneCount,
    vertexCapacity,
    boneCapacity,
    weightThreshold,
    byteLength: CHARACTER_GPU_SKIN_FRAME_BYTES,
    boneByteLength: boneCapacity * 64,
    get params() { return new Float32Array(frame); },
    get boneMatrices() { return new Float32Array(bones); },
  });
  ownedFrame.add(packet);
  const matrices = { bones, inverse: frame.subarray(0, 16), world: frame.subarray(16, 32) };
  frameMetadata.set(packet, matrices);
  if (input.staticPacket != null) validateArithmetic(input.staticPacket, packet, matrices);
  return packet;
}

export function isOwnedCharacterGpuSkinStatic(packet) {
  return ownedStatic.has(packet);
}

export function isOwnedCharacterGpuSkinFrame(packet) {
  return ownedFrame.has(packet);
}

/**
 * Preflight for a kernel dispatch: owned packets, capacity agreement, output room.
 * Does not upload, encode, or claim GPU execution.
 */
export function validateCharacterGpuSkinDispatch(staticPacket, framePacket, outputFloatCapacity) {
  if (!ownedStatic.has(staticPacket)) throw new TypeError('owned static packet required');
  if (!ownedFrame.has(framePacket)) throw new TypeError('owned frame packet required');
  if (staticPacket.vertexCount !== framePacket.vertexCount
      || staticPacket.vertexCapacity !== framePacket.vertexCapacity
      || staticPacket.boneCapacity !== framePacket.boneCapacity) {
    throw new RangeError('static/frame packet capacities disagree');
  }
  const need = framePacket.vertexCapacity * CHARACTER_GPU_SKIN_POSED_STRIDE_FLOATS;
  validateArithmetic(staticPacket, framePacket, frameMetadata.get(framePacket));
  if (!Number.isSafeInteger(outputFloatCapacity) || outputFloatCapacity < need) {
    throw new RangeError('posed output capacity insufficient for vertexCapacity');
  }
  return true;
}

/**
 * Platform-neutral GPU foot-min + headlamp support uniform packer.
 * Semantic oracle: engine/character/index.js snapModelMatrixFeetUpOnly + getHeadlampPosition.
 * Host/RHI integration and gameplay enablement are out of scope.
 */

import { requireCharacterPoseEpoch } from './pose-epoch.mjs';

export const CHARACTER_GPU_SUPPORT_UNIFORM_FLOATS = 32;
export const CHARACTER_GPU_SUPPORT_UNIFORM_BYTES = 128;
export const CHARACTER_GPU_SUPPORT_WORKGROUP_SIZE = 64;
export const CHARACTER_GPU_SUPPORT_MAX_VERTICES = 131072;
export const CHARACTER_GPU_SUPPORT_POSED_STRIDE_FLOATS = 8;
export const CHARACTER_GPU_SUPPORT_POSED_STRIDE_BYTES = 32;
export const CHARACTER_GPU_SUPPORT_FINAL_VEC4_COUNT = 6;
export const CHARACTER_GPU_SUPPORT_NORMAL_OFFSET = Math.fround(0.07);

const F32_MAX = 3.4028234663852886e38;
const ownedUniforms = new WeakSet();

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

function requireUnitUp(up, label) {
  if (up == null || typeof up !== 'object') {
    throw new TypeError(`${label} must be an object with x,y,z`);
  }
  const x = requireExactF32(up.x, `${label}.x`);
  const y = requireExactF32(up.y, `${label}.y`);
  const z = requireExactF32(up.z, `${label}.z`);
  const len2 = Math.fround(Math.fround(Math.fround(x * x) + Math.fround(y * y)) + Math.fround(z * z));
  if (!Number.isFinite(len2) || Math.abs(len2 - 1) > 0.000002) {
    throw new RangeError(`${label} must be unit length within f32 rounding tolerance`);
  }
  return { x, y, z };
}

/** groupCount = ceil(vertexCount / 64). */
export function characterGpuSupportGroupCount(vertexCount) {
  const n = requireSafeInteger(vertexCount, 'vertexCount');
  if (n <= 0 || n > CHARACTER_GPU_SUPPORT_MAX_VERTICES) {
    throw new RangeError(`vertexCount out of range 1..${CHARACTER_GPU_SUPPORT_MAX_VERTICES}`);
  }
  return Math.ceil(n / CHARACTER_GPU_SUPPORT_WORKGROUP_SIZE);
}

/** Total vec4 slots: groupCount partials + 4 model columns + lamp + details. */
export function characterGpuSupportOutputVec4Count(vertexCount) {
  return characterGpuSupportGroupCount(vertexCount) + CHARACTER_GPU_SUPPORT_FINAL_VEC4_COUNT;
}

export function characterGpuSupportOutputFloatCount(vertexCount) {
  return characterGpuSupportOutputVec4Count(vertexCount) * 4;
}

export function characterGpuSupportOutputByteLength(vertexCount) {
  return characterGpuSupportOutputVec4Count(vertexCount) * 16;
}

/**
 * Pack immutable 128B support uniform. Caller supplies explicit revision.
 * Mutable source identity is never ownership.
 *
 * @param {{
 *   revision: number,
 *   modelMatrix: Float32Array|ArrayLike<number>,
 *   up: {x:number,y:number,z:number},
 *   targetFootHeight: number,
 *   vertexCount: number,
 *   vertexCapacity: number,
 *   headlampIndex: number,
 *   grounded: boolean|number,
 *   normalOffset?: number,
 * }} input
 */
export function packCharacterGpuSupportUniform(input) {
  if (input == null || typeof input !== 'object') {
    throw new TypeError('support uniform input must be an object');
  }
  if (!Object.hasOwn(input, 'revision')) {
    throw new TypeError('support uniform requires explicit revision');
  }
  const revision = requireSafeInteger(input.revision, 'revision');
  const poseEpoch = requireCharacterPoseEpoch(input.poseEpoch ?? 0);
  const vertexCount = requireSafeInteger(input.vertexCount, 'vertexCount');
  const vertexCapacity = requireSafeInteger(input.vertexCapacity, 'vertexCapacity');
  const headlampIndex = requireSafeInteger(input.headlampIndex, 'headlampIndex');

  if (vertexCount <= 0 || vertexCount > CHARACTER_GPU_SUPPORT_MAX_VERTICES) {
    throw new RangeError(`vertexCount out of range 1..${CHARACTER_GPU_SUPPORT_MAX_VERTICES}`);
  }
  if (vertexCapacity < vertexCount || vertexCapacity > CHARACTER_GPU_SUPPORT_MAX_VERTICES) {
    throw new RangeError('vertexCapacity must satisfy vertexCount..MAX_VERTICES');
  }
  if (headlampIndex < 0 || headlampIndex >= vertexCount) {
    throw new RangeError('headlampIndex must be in [0, vertexCount)');
  }

  let grounded;
  if (input.grounded === true || input.grounded === 1) grounded = 1;
  else if (input.grounded === false || input.grounded === 0) grounded = 0;
  else throw new RangeError('grounded must be 0|1 or boolean');

  requireAffineMat4(input.modelMatrix, 'modelMatrix');
  const up = requireUnitUp(input.up, 'up');
  const targetFootHeight = requireExactF32(input.targetFootHeight, 'targetFootHeight');
  const normalOffset = Object.hasOwn(input, 'normalOffset')
    ? requireExactF32(input.normalOffset, 'normalOffset')
    : CHARACTER_GPU_SUPPORT_NORMAL_OFFSET;

  // Reject transforms whose projected height axes already overflow f32.
  const hx = Math.fround(input.modelMatrix[0] * up.x + input.modelMatrix[1] * up.y + input.modelMatrix[2] * up.z);
  const hy = Math.fround(input.modelMatrix[4] * up.x + input.modelMatrix[5] * up.y + input.modelMatrix[6] * up.z);
  const hz = Math.fround(input.modelMatrix[8] * up.x + input.modelMatrix[9] * up.y + input.modelMatrix[10] * up.z);
  const ht = Math.fround(input.modelMatrix[12] * up.x + input.modelMatrix[13] * up.y + input.modelMatrix[14] * up.z);
  for (const [label, v] of [['hx', hx], ['hy', hy], ['hz', hz], ['ht', ht]]) {
    if (!Number.isFinite(v) || Math.abs(v) > F32_MAX) {
      throw new RangeError(`support height axis ${label} exceeds finite f32`);
    }
  }

  const groupCount = characterGpuSupportGroupCount(vertexCount);
  const floats = new Float32Array(CHARACTER_GPU_SUPPORT_UNIFORM_FLOATS);
  const words = new Uint32Array(floats.buffer);
  copyMat4(floats, input.modelMatrix, 0);
  floats[16] = up.x;
  floats[17] = up.y;
  floats[18] = up.z;
  floats[19] = targetFootHeight;
  words[20] = vertexCount;
  words[21] = vertexCapacity;
  words[22] = headlampIndex;
  words[23] = groupCount;
  words[24] = grounded;
  words[25] = poseEpoch;
  words[26] = 0;
  words[27] = 0;
  floats[28] = normalOffset;
  floats[29] = 0;
  floats[30] = 0;
  floats[31] = 0;

  const outputVec4Count = groupCount + CHARACTER_GPU_SUPPORT_FINAL_VEC4_COUNT;
  const packet = Object.freeze({
    kind: 'character-gpu-support-uniform',
    poseEpoch,
    revision,
    vertexCount,
    vertexCapacity,
    headlampIndex,
    groupCount,
    grounded,
    normalOffset,
    targetFootHeight,
    byteLength: CHARACTER_GPU_SUPPORT_UNIFORM_BYTES,
    posedFloatCapacity: vertexCapacity * CHARACTER_GPU_SUPPORT_POSED_STRIDE_FLOATS,
    posedByteLength: vertexCapacity * CHARACTER_GPU_SUPPORT_POSED_STRIDE_BYTES,
    outputVec4Count,
    outputFloatCount: outputVec4Count * 4,
    outputByteLength: outputVec4Count * 16,
    get params() { return new Float32Array(floats); },
    get words() { return new Uint32Array(words); },
  });
  ownedUniforms.add(packet);
  return packet;
}

export function isOwnedCharacterGpuSupportUniform(packet) {
  return ownedUniforms.has(packet);
}

/**
 * Preflight for sequential partial/finalize dispatch on the same buffers.
 * Does not upload, encode, or claim GPU execution.
 */
export function validateCharacterGpuSupportDispatch(uniformPacket, posedFloatCapacity, outputFloatCapacity) {
  if (!ownedUniforms.has(uniformPacket)) {
    throw new TypeError('owned support uniform packet required');
  }
  const needPosed = uniformPacket.vertexCapacity * CHARACTER_GPU_SUPPORT_POSED_STRIDE_FLOATS;
  if (!Number.isSafeInteger(posedFloatCapacity) || posedFloatCapacity < needPosed) {
    throw new RangeError('posed vertex capacity insufficient for vertexCapacity');
  }
  const needOut = uniformPacket.outputFloatCount;
  if (!Number.isSafeInteger(outputFloatCapacity) || outputFloatCapacity < needOut) {
    throw new RangeError('support output capacity insufficient for groupCount+final');
  }
  return true;
}

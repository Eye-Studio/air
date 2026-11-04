const MAX_VERTICES = 1_048_576;
const MAX_BONES = 65_536;

function count(value, max, name) {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new RangeError(`${name} must be an integer in [1, ${max}]`);
  }
  return value;
}

function array(value, length, name) {
  if (!(Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView)))
      || value.length !== length) throw new TypeError(`${name} requires ${length} numeric elements`);
  if (typeof SharedArrayBuffer !== 'undefined' && value.buffer instanceof SharedArrayBuffer) {
    throw new TypeError(`${name} cannot use a shared buffer`);
  }
  return value;
}

function finite(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${name} must be finite`);
  if (!Number.isFinite(Math.fround(value))) throw new RangeError(`${name} overflows f32`);
  return value;
}

function matrixCopy(input, matrices, name) {
  array(input, matrices * 16, name);
  const result = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) result[i] = finite(input[i], name);
  for (let i = 0; i < input.length; i += 16) {
    // Check the original values: f32 rounding must not conceal perspective.
    if (input[i + 3] !== 0 || input[i + 7] !== 0 || input[i + 11] !== 0 || input[i + 15] !== 1) {
      throw new RangeError(`${name} must be affine`);
    }
  }
  return result;
}

export function packSkinGpuBind(skinData, { boneCount, weightThreshold = 1e-4 } = {}) {
  if (!skinData || typeof skinData !== 'object') throw new TypeError('skinData required');
  const n = count(skinData.vertexCount, MAX_VERTICES, 'vertexCount');
  count(boneCount, MAX_BONES, 'boneCount');
  if (typeof weightThreshold !== 'number' || !Number.isFinite(weightThreshold)) {
    throw new TypeError('weightThreshold must be finite');
  }
  const positions = array(skinData.bindPositions, n * 3, 'bindPositions');
  const normals = array(skinData.bindNormals, n * 3, 'bindNormals');
  const indices = array(skinData.skinIndices, n * 4, 'skinIndices');
  const weights = array(skinData.skinWeights, n * 4, 'skinWeights');
  const bytes = new Uint8Array(n * 64);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < n; i++) {
    const base = i * 64;
    for (let j = 0; j < 3; j++) {
      view.setFloat32(base + j * 4, finite(positions[i * 3 + j], 'bindPositions'), true);
      view.setFloat32(base + 16 + j * 4, finite(normals[i * 3 + j], 'bindNormals'), true);
    }
    let mask = 0;
    for (let j = 0; j < 4; j++) {
      const offset = i * 4 + j;
      const weight = finite(weights[offset], 'skinWeights');
      const index = indices[offset];
      if (!Number.isSafeInteger(index)) throw new TypeError('skinIndices must be safe integers');
      const active = !(weight < weightThreshold);
      if (active && (index < 0 || index >= boneCount)) throw new RangeError('active skin index outside bone palette');
      if (active) mask |= 1 << j;
      // Inactive source indices are never dereferenced; canonicalize instead of wrapping.
      view.setUint32(base + 32 + j * 4, active ? index : 0, true);
      view.setFloat32(base + 48 + j * 4, weight, true);
    }
    view.setUint32(base + 12, mask, true);
  }
  return bytes;
}

export function packSkinGpuPose({ boneMatrices, bindMatrixInverse, matrixWorld, vertexCount } = {}) {
  count(vertexCount, MAX_VERTICES, 'vertexCount');
  const boneCount = count(boneMatrices?.length / 16, MAX_BONES, 'boneCount');
  const bones = matrixCopy(boneMatrices, boneCount, 'boneMatrices');
  const bind = matrixCopy(bindMatrixInverse, 1, 'bindMatrixInverse');
  const world = matrixCopy(matrixWorld, 1, 'matrixWorld');
  const uniform = new Uint8Array(144);
  const view = new DataView(uniform.buffer);
  for (let i = 0; i < 16; i++) {
    view.setFloat32(i * 4, bind[i], true);
    view.setFloat32(64 + i * 4, world[i], true);
  }
  view.setUint32(128, vertexCount, true);
  view.setUint32(132, boneCount, true);
  return { bones, uniform };
}

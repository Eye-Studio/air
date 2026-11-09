import { createCharacterShadowBvh, MAX_CHARACTER_SHADOW_TRIS } from '../character/shadow-bvh.mjs';

function finiteArray(value, name) {
  if (!(value instanceof Float32Array)) throw new TypeError(`${name} must be Float32Array`);
  for (const x of value) {
    if (!Number.isFinite(x)) throw new RangeError(`${name} must be finite`);
  }
}

function material(value) {
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new RangeError('materialIndex must be an integer in 0..65535');
  }
}

/** Build an owned, local-metre snapshot. Callers must rebase before supplying f32 positions. */
export function createStaticMeshQueryPacket(meshes) {
  if (!Array.isArray(meshes)) throw new TypeError('meshes must be an array');
  if (meshes.length < 1 || meshes.length > 64) throw new RangeError('expected 1..64 meshes');
  let vertexCount = 0;
  let triCount = 0;
  for (const mesh of meshes) {
    if (!mesh || typeof mesh !== 'object') throw new TypeError('invalid mesh');
    const { positions, normals, uvs, indices, materialIndex } = mesh;
    if (!(positions instanceof Float32Array) || positions.length > MAX_CHARACTER_SHADOW_TRIS * 9) {
      throw new RangeError('vertex budget exceeded');
    }
    finiteArray(positions, 'positions');
    finiteArray(normals, 'normals');
    finiteArray(uvs, 'uvs');
    if (!positions.length || positions.length % 3 || normals.length !== positions.length
      || uvs.length !== positions.length / 3 * 2) throw new RangeError('invalid vertex array shapes');
    if (!(indices instanceof Uint16Array) && !(indices instanceof Uint32Array)) {
      throw new TypeError('indices must be Uint16Array or Uint32Array');
    }
    if (!indices.length || indices.length % 3) throw new RangeError('expected complete triangles');
    triCount += indices.length / 3;
    if (triCount > MAX_CHARACTER_SHADOW_TRIS) throw new RangeError('triangle budget exceeded');
    for (const index of indices) {
      if (index >= positions.length / 3) throw new RangeError('index out of range');
    }
    for (let i = 0; i < normals.length; i += 3) {
      if (!(Math.hypot(normals[i], normals[i + 1], normals[i + 2]) > 0)) {
        throw new RangeError('normal must be nonzero');
      }
    }
    material(materialIndex);
    vertexCount += positions.length / 3;
    if (vertexCount > MAX_CHARACTER_SHADOW_TRIS * 3) throw new RangeError('combined vertex budget exceeded');
  }

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const indices = new Uint32Array(triCount * 3);
  const normals = new Float32Array(triCount * 12);
  let vertexBase = 0;
  let triangleBase = 0;
  for (const mesh of meshes) {
    positions.set(mesh.positions, vertexBase * 3);
    uvs.set(mesh.uvs, vertexBase * 2);
    for (let i = 0; i < mesh.indices.length; i++) {
      const index = mesh.indices[i];
      indices[triangleBase * 3 + i] = vertexBase + index;
      const n = index * 3;
      // Math.hypot and division run in f64 before the normalized f32 store.
      const length = Math.hypot(mesh.normals[n], mesh.normals[n + 1], mesh.normals[n + 2]);
      const out = (triangleBase + Math.floor(i / 3)) * 12 + (i % 3) * 3;
      for (let k = 0; k < 3; k++) normals[out + k] = mesh.normals[n + k] / length;
    }
    vertexBase += mesh.positions.length / 3;
    triangleBase += mesh.indices.length / 3;
  }
  const bvh = createCharacterShadowBvh(positions, indices);
  bvh.refit(positions, uvs, new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
  let t = 0;
  for (const mesh of meshes) {
    for (let i = 0; i < mesh.indices.length / 3; i++, t++) {
      bvh.data[bvh.triangleOffset + t * 16 + 15] = mesh.materialIndex;
    }
  }
  // Bounds are the builder's conservative padded root bounds, not global positions.
  return {
    nodeCount: bvh.nodeCount, triangleOffset: bvh.triangleOffset, triCount,
    data: bvh.data, normals,
    bounds: { min: Array.from(bvh.data.subarray(0, 3)), max: Array.from(bvh.data.subarray(4, 7)) },
  };
}

/** Validate an owned upload snapshot once, never in a per-ray query loop. */
export function validateStaticMeshQueryPacket(packet) {
  if (!packet || typeof packet !== 'object') throw new TypeError('invalid packet');
  const { nodeCount, triangleOffset, triCount, data, normals, bounds } = packet;
  if (!Number.isInteger(triCount) || triCount < 1 || triCount > MAX_CHARACTER_SHADOW_TRIS
    || nodeCount !== triCount * 2 - 1 || triangleOffset !== nodeCount * 8) {
    throw new RangeError('invalid packet counts');
  }
  if (!(data instanceof Float32Array) || !(normals instanceof Float32Array)) {
    throw new TypeError('packet arrays must be Float32Array');
  }
  if (data.length !== triangleOffset + triCount * 16 || normals.length !== triCount * 12) {
    throw new RangeError('invalid packet array lengths');
  }
  finiteArray(data, 'data');
  finiteArray(normals, 'normals');
  for(let i=0;i<data.length;i++){
    const nodeWord=i<triangleOffset?i%8:-1,triangleWord=i>=triangleOffset?(i-triangleOffset)%16:-1;
    if((nodeWord>=0&&nodeWord!==3&&nodeWord!==7||triangleWord>=0&&triangleWord<9)&&Math.abs(data[i])>=1e8)
      throw new RangeError('geometry must remain in the local query frame');
  }
  if (!bounds || bounds.min?.length !== 3 || bounds.max?.length !== 3) {
    throw new RangeError('invalid packet bounds');
  }
  for (let k = 0; k < 3; k++) {
    if (bounds.min[k] !== data[k] || bounds.max[k] !== data[4 + k]) {
      throw new RangeError('packet bounds must match root');
    }
  }
  const seen = new Uint8Array(triCount);
  let leaves = 0;
  for (let i = 0; i < nodeCount; i++) {
    const b = i * 8;
    const escape = data[b + 3];
    const triangle = data[b + 7];
    if (!Number.isInteger(escape) || escape <= i || escape > nodeCount
      || (i === 0 && escape !== nodeCount)) throw new RangeError('invalid preorder escape');
    for (let k = 0; k < 3; k++) {
      if (data[b + k] > data[b + 4 + k]) throw new RangeError('inverted node bounds');
    }
    if (triangle === -1) {
      const left = i + 1;
      const right = data[left * 8 + 3];
      if (left >= escape || !Number.isInteger(right) || right <= left || right >= escape
        || data[right * 8 + 3] !== escape) throw new RangeError('invalid child escapes');
      for (const child of [left, right]) {
        for (let k = 0; k < 3; k++) {
          if (data[b + k] > data[child * 8 + k]
            || data[b + 4 + k] < data[child * 8 + 4 + k]) {
            throw new RangeError('parent bounds do not enclose child');
          }
        }
      }
    } else {
      if (!Number.isInteger(triangle) || triangle < 0 || triangle >= triCount
        || seen[triangle] || escape !== i + 1) throw new RangeError('invalid leaf identity');
      seen[triangle] = 1;
      leaves++;
      const p = triangleOffset + triangle * 16;
      for (let v = 0; v < 3; v++) {
        for (let k = 0; k < 3; k++) {
          const x = data[p + v * 3 + k];
          if (x < data[b + k] || x > data[b + 4 + k]) {
            throw new RangeError('leaf bounds do not enclose triangle');
          }
        }
      }
    }
  }
  if (leaves !== triCount) throw new RangeError('missing triangle IDs');
  for (let t = 0; t < triCount; t++) {
    material(data[triangleOffset + t * 16 + 15]);
    for (let v = 0; v < 3; v++) {
      const n = t * 12 + v * 3;
      if (Math.abs(Math.hypot(normals[n], normals[n + 1], normals[n + 2]) - 1) > 1e-5) {
        throw new RangeError('normal must be normalized and nonzero');
      }
    }
    for (let k = 9; k < 12; k++) {
      if (normals[t * 12 + k] !== 0) throw new RangeError('normal padding must be zero');
    }
  }
  return packet;
}

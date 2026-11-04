/**
 * Stackless, refittable full-mesh character shadow BVH.
 * Matches native/src/character/bvh.rs WGSL packet ABI:
 *   node = lo.xyz, escape, hi.xyz, triangle (-1 internal)
 *   triangles follow nodes: 16 floats = 9 xyz + 6 uv + pad
 */

export const MAX_CHARACTER_SHADOW_TRIS = 131072;
const BOUNDS_PAD = 1e-4;
const MAX_F32_INDEX = 1 << 24;
const ownedTopology = new WeakMap();

export function getCharacterShadowTopologySnapshot(packet) {
  const owned = ownedTopology.get(packet);
  if (!owned) return null;
  const nodeCount = owned.leafTri.length;
  const nodes = new Float32Array(nodeCount * 8);
  for (let i = nodeCount - 1; i >= 0; i--) {
    const triangle = owned.leafTri[i];
    nodes[i * 8 + 7] = triangle;
    nodes[i * 8 + 3] = triangle >= 0 ? i + 1 : nodes[owned.rightOff[i] + 3];
  }
  return { vertexCount: owned.vertexCount, indices: new Uint32Array(owned.indices), nodes };
}

function requireIndices(indices) {
  if (!(indices instanceof Uint16Array) && !(indices instanceof Uint32Array)) {
    throw new TypeError('indices must be Uint16Array or Uint32Array');
  }
  if (indices.length === 0 || indices.length % 3 !== 0) {
    throw new RangeError('indices must contain complete triangles');
  }
  const triCount = indices.length / 3;
  if (triCount > MAX_CHARACTER_SHADOW_TRIS) {
    throw new RangeError(`triangle count ${triCount} exceeds max ${MAX_CHARACTER_SHADOW_TRIS}`);
  }
  for (let i = 0; i < indices.length; i++) {
    const idx = indices[i];
    if (!Number.isInteger(idx) || idx < 0) {
      throw new RangeError('indices contain invalid values');
    }
  }
  return triCount;
}

function cmpAxis(centers, axis, a, b) {
  const av = centers[a * 3 + axis];
  const bv = centers[b * 3 + axis];
  return av < bv ? -1 : av > bv ? 1 : 0;
}

/** Partition so order[nth] is in sorted place (Rust select_nth_unstable_by). */
function selectNth(order, begin, end, nth, centers, axis) {
  let left = begin;
  let right = end - 1;
  while (left < right) {
    let i = left;
    let j = right;
    const pivot = order[(left + right) >> 1];
    while (i <= j) {
      while (cmpAxis(centers, axis, order[i], pivot) < 0) i++;
      while (cmpAxis(centers, axis, order[j], pivot) > 0) j--;
      if (i <= j) {
        const tmp = order[i];
        order[i] = order[j];
        order[j] = tmp;
        i++;
        j--;
      }
    }
    if (nth <= j) right = j;
    else if (nth >= i) left = i;
    else return;
  }
}

/**
 * @param {Float32Array} positions flat xyz
 * @param {Uint16Array|Uint32Array} indices triangle list
 * @returns {{ nodeCount: number, triangleOffset: number, triCount: number, data: Float32Array, refit: Function }}
 */
export function createCharacterShadowBvh(positions, indices) {
  return createShadowBvh(positions, indices, false);
}

/** Full silhouette geometry only. UV material/ray-subset packets must use the generic API. */
export function createCharacterShadowGeometryBvh(positions, indices) {
  return createShadowBvh(positions, indices, true);
}

function createShadowBvh(positions, indices, geometryOnly) {
  if (!(positions instanceof Float32Array)) {
    throw new TypeError('positions must be Float32Array');
  }
  if (positions.length === 0 || positions.length % 3 !== 0) {
    throw new RangeError('positions length must be a non-empty multiple of 3');
  }
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i])) throw new RangeError('positions contains non-finite values');
  }

  const triCount = requireIndices(indices);
  const vertexCount = positions.length / 3;
  const indexSnapshot = indices instanceof Uint32Array
    ? new Uint32Array(indices)
    : Uint32Array.from(indices);

  let maxIndex = 0;
  for (let i = 0; i < indexSnapshot.length; i++) {
    const idx = indexSnapshot[i];
    if (idx >= vertexCount) {
      throw new RangeError(`index ${idx} out of range for ${vertexCount} vertices`);
    }
    if (idx > maxIndex) maxIndex = idx;
  }

  const posSnapshot = new Float32Array(positions);

  const centers = new Float32Array(triCount * 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = indexSnapshot[t * 3];
    const i1 = indexSnapshot[t * 3 + 1];
    const i2 = indexSnapshot[t * 3 + 2];
    centers[t * 3] = (posSnapshot[i0 * 3] + posSnapshot[i1 * 3] + posSnapshot[i2 * 3]) / 3;
    centers[t * 3 + 1] = (posSnapshot[i0 * 3 + 1] + posSnapshot[i1 * 3 + 1] + posSnapshot[i2 * 3 + 1]) / 3;
    centers[t * 3 + 2] = (posSnapshot[i0 * 3 + 2] + posSnapshot[i1 * 3 + 2] + posSnapshot[i2 * 3 + 2]) / 3;
  }

  const order = new Uint32Array(triCount);
  for (let i = 0; i < triCount; i++) order[i] = i;

  /** @type {{ escape: number, triangle: number }[]} */
  const nodes = [];

  function build(begin, end) {
    const index = nodes.length;
    nodes.push({ escape: 0, triangle: -1 });
    const count = end - begin;
    if (count === 1) {
      nodes[index].triangle = order[begin];
    } else {
      const extent = [0, 0, 0];
      for (let k = 0; k < 3; k++) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = begin; i < end; i++) {
          const v = centers[order[i] * 3 + k];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
        extent[k] = hi - lo;
      }
      let axis = 0;
      if (extent[1] >= extent[axis]) axis = 1;
      if (extent[2] >= extent[axis]) axis = 2;
      const mid = begin + ((end - begin) >> 1);
      selectNth(order, begin, end, mid, centers, axis);
      build(begin, mid);
      build(mid, end);
    }
    nodes[index].escape = nodes.length;
  }

  build(0, triCount);

  if (nodes.length >= MAX_F32_INDEX) {
    throw new RangeError('BVH integer encoding exceeds f32 precision');
  }
  if (triCount >= MAX_F32_INDEX) {
    throw new RangeError('triangle index encoding exceeds f32 precision');
  }

  const nodeCount = nodes.length;
  const triangleOffset = nodeCount * 8;
  const dataLen = triangleOffset + triCount * 16;
  const data = new Float32Array(dataLen);
  const transformed = new Float32Array(positions.length);
  let aliasedLeafBounds = null;
  // Pack leaf bounds directly; reduce only internal nodes in reverse preorder.
  const triangleLeafOff = new Int32Array(triCount);
  const internalOff = new Int32Array(triCount - 1);
  let internalCount = 0;
  // Precomputed right-child float offset for internal nodes (unused for leaves).
  const rightOff = new Int32Array(nodeCount);
  for (let i = 0; i < nodeCount; i++) {
    const escape = nodes[i].escape;
    const tri = nodes[i].triangle;
    data[i * 8 + 3] = escape;
    data[i * 8 + 7] = tri;
    if (tri < 0) {
      internalOff[internalCount++] = i * 8;
      rightOff[i] = nodes[i + 1].escape * 8;
    } else {
      triangleLeafOff[tri] = i * 8;
    }
  }

  function refit(nextPositions, uvs, modelMatrix) {
      if (!(nextPositions instanceof Float32Array)) {
        throw new TypeError('positions must be Float32Array');
      }
      if (!geometryOnly && !(uvs instanceof Float32Array)) {
        throw new TypeError('uvs must be Float32Array');
      }
      if (nextPositions.length < (maxIndex + 1) * 3 || nextPositions.length % 3 !== 0) {
        throw new RangeError('refit positions length invalid');
      }
      if (!geometryOnly && (uvs.length < (maxIndex + 1) * 2 || uvs.length % 2 !== 0)) {
        throw new RangeError('refit uvs length invalid');
      }
      const model = modelMatrix instanceof Float32Array
        ? modelMatrix
        : Float32Array.from(modelMatrix);
      if (model.length !== 16) throw new RangeError('modelMatrix must have 16 elements');
      for (let i = 0; i < 16; i++) {
        if (!Number.isFinite(model[i])) throw new RangeError('modelMatrix contains non-finite values');
      }
      if (nextPositions.length !== transformed.length) throw new RangeError('refit topology vertex count changed');

      const m0 = model[0], m1 = model[1], m2 = model[2];
      const m4 = model[4], m5 = model[5], m6 = model[6];
      const m8 = model[8], m9 = model[9], m10 = model[10];
      const m12 = model[12], m13 = model[13], m14 = model[14];

      // Shared vertices are transformed once, not once per incident triangle.
      for (let i = 0; i < nextPositions.length; i += 3) {
        const px = nextPositions[i], py = nextPositions[i + 1], pz = nextPositions[i + 2];
        if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz)) {
          throw new RangeError('positions contains non-finite values');
        }
        // Store through Float32Array so f32 overflow becomes non-finite before publish.
        transformed[i] = m12 + m0 * px + m4 * py + m8 * pz;
        transformed[i + 1] = m13 + m1 * px + m5 * py + m9 * pz;
        transformed[i + 2] = m14 + m2 * px + m6 * py + m10 * pz;
        if (
          !Number.isFinite(transformed[i])
          || !Number.isFinite(transformed[i + 1])
          || !Number.isFinite(transformed[i + 2])
        ) {
          throw new RangeError('transformed positions overflow f32');
        }
      }
      // UVs may mutate every refit; never cache by buffer identity.
      if (!geometryOnly) {
        for (let i = 0; i < uvs.length; i++) {
          if (!Number.isFinite(uvs[i])) throw new RangeError('uvs contains non-finite values');
        }
      }

      // Aliased UV reads must observe triangle writes, but not early leaf writes.
      const boundsOutput = !geometryOnly && uvs.buffer === data.buffer
        ? (aliasedLeafBounds ??= new Float32Array(nodeCount * 8))
        : data;

      const base = triangleOffset;
      for (let t = 0; t < triCount; t++) {
        const o = base + t * 16;
        const i0 = indexSnapshot[t * 3];
        const i1 = indexSnapshot[t * 3 + 1];
        const i2 = indexSnapshot[t * 3 + 2];
        const p0 = i0 * 3;
        const p1 = i1 * 3;
        const p2 = i2 * 3;
        const x0 = transformed[p0], y0 = transformed[p0 + 1], z0 = transformed[p0 + 2];
        const x1 = transformed[p1], y1 = transformed[p1 + 1], z1 = transformed[p1 + 2];
        const x2 = transformed[p2], y2 = transformed[p2 + 1], z2 = transformed[p2 + 2];
        data[o] = x0; data[o + 1] = y0; data[o + 2] = z0;
        data[o + 3] = x1; data[o + 4] = y1; data[o + 5] = z1;
        data[o + 6] = x2; data[o + 7] = y2; data[o + 8] = z2;
        if (!geometryOnly) {
          const u0 = i0 * 2;
          const u1 = i1 * 2;
          const u2 = i2 * 2;
          data[o + 9] = uvs[u0]; data[o + 10] = uvs[u0 + 1];
          data[o + 11] = uvs[u1]; data[o + 12] = uvs[u1 + 1];
          data[o + 13] = uvs[u2]; data[o + 14] = uvs[u2 + 1];
        }
        // pad at o+15 stays 0 from buffer init; avoid per-triangle store

        let minx = x0 < x1 ? x0 : x1; if (x2 < minx) minx = x2;
        let maxx = x0 > x1 ? x0 : x1; if (x2 > maxx) maxx = x2;
        let miny = y0 < y1 ? y0 : y1; if (y2 < miny) miny = y2;
        let maxy = y0 > y1 ? y0 : y1; if (y2 > maxy) maxy = y2;
        let minz = z0 < z1 ? z0 : z1; if (z2 < minz) minz = z2;
        let maxz = z0 > z1 ? z0 : z1; if (z2 > maxz) maxz = z2;
        const lb = triangleLeafOff[t];
        boundsOutput[lb] = minx - BOUNDS_PAD;
        boundsOutput[lb + 1] = miny - BOUNDS_PAD;
        boundsOutput[lb + 2] = minz - BOUNDS_PAD;
        boundsOutput[lb + 4] = maxx + BOUNDS_PAD;
        boundsOutput[lb + 5] = maxy + BOUNDS_PAD;
        boundsOutput[lb + 6] = maxz + BOUNDS_PAD;
      }

      if (boundsOutput !== data) {
        for (let t = 0; t < triCount; t++) {
          const b = triangleLeafOff[t];
          data[b] = boundsOutput[b];
          data[b + 1] = boundsOutput[b + 1];
          data[b + 2] = boundsOutput[b + 2];
          data[b + 4] = boundsOutput[b + 4];
          data[b + 5] = boundsOutput[b + 5];
          data[b + 6] = boundsOutput[b + 6];
        }
      }

      for (let k = internalCount - 1; k >= 0; k--) {
        const b = internalOff[k];
        const left = b + 8;
        const right = rightOff[b >> 3];
        const lx = data[left], rx = data[right];
        data[b] = lx < rx ? lx : rx;
        const ly = data[left + 1], ry = data[right + 1];
        data[b + 1] = ly < ry ? ly : ry;
        const lz = data[left + 2], rz = data[right + 2];
        data[b + 2] = lz < rz ? lz : rz;
        const hx = data[left + 4], hxr = data[right + 4];
        data[b + 4] = hx > hxr ? hx : hxr;
        const hy = data[left + 5], hyr = data[right + 5];
        data[b + 5] = hy > hyr ? hy : hyr;
        const hz = data[left + 6], hzr = data[right + 6];
        data[b + 6] = hz > hzr ? hz : hzr;
      }
      return packet;
  }
  const packet = {
    nodeCount,
    triangleOffset,
    triCount,
    data,
    refit: geometryOnly ? () => {
      throw new TypeError('Geometry-only BVH requires refitPositions(positions, modelMatrix)');
    } : refit,
    ...(geometryOnly ? { refitPositions(nextPositions, modelMatrix) {
      return refit(nextPositions, undefined, modelMatrix);
    } } : {}),
  };

  // GPU provenance retains node-to-triangle ids; CPU refit uses the inverse offsets.
  const leafTri = Int32Array.from(nodes, node => node.triangle);
  ownedTopology.set(packet, { vertexCount, indices: indexSnapshot, leafTri, rightOff });
  return packet;
}

/** Platform-neutral CPU skinning matching browser bakeSkinnedFrame output semantics. */

export const SKIN_WEIGHT_THRESHOLD = 1e-4;

function applyMat4ToPoint(out, m, x, y, z) {
  out[0] = m[0] * x + m[4] * y + m[8] * z + m[12];
  out[1] = m[1] * x + m[5] * y + m[9] * z + m[13];
  out[2] = m[2] * x + m[6] * y + m[10] * z + m[14];
}

function normalize3(out) {
  const len = Math.hypot(out[0], out[1], out[2]) || 1;
  out[0] /= len;
  out[1] /= len;
  out[2] /= len;
}

function readAttrComponent(attr, index, component) {
  if (typeof attr.getComponent === 'function') return attr.getComponent(index, component);
  return attr.array[index * attr.itemSize + component];
}

/**
 * Prepare immutable bind-space positions/normals and packed skin influences once.
 * Normal prep matches historical Vector3.applyMatrix4(bindMatrix).normalize().
 * Call only after geometry and bindMatrix are final (post prepare-model / foot-root align).
 */
export function prepareBindSkinData(geometry, bindMatrixElements) {
  const posAttr = geometry.attributes.position;
  const normAttr = geometry.attributes.normal;
  const skinIndex = geometry.attributes.skinIndex;
  const skinWeight = geometry.attributes.skinWeight;
  const count = posAttr.count;
  const bindPositions = new Float32Array(count * 3);
  const bindNormals = new Float32Array(count * 3);
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);
  const bindMatrix = bindMatrixElements.length === 16
    ? bindMatrixElements
    : Float32Array.from(bindMatrixElements);
  const tmp = new Float32Array(3);

  for (let i = 0; i < count; i++) {
    const px = readAttrComponent(posAttr, i, 0);
    const py = readAttrComponent(posAttr, i, 1);
    const pz = readAttrComponent(posAttr, i, 2);
    applyMat4ToPoint(tmp, bindMatrix, px, py, pz);
    const o = i * 3;
    bindPositions[o] = tmp[0];
    bindPositions[o + 1] = tmp[1];
    bindPositions[o + 2] = tmp[2];

    const nx = readAttrComponent(normAttr, i, 0);
    const ny = readAttrComponent(normAttr, i, 1);
    const nz = readAttrComponent(normAttr, i, 2);
    // Preserve historical point-style bind transform on normals (not a normal matrix).
    applyMat4ToPoint(tmp, bindMatrix, nx, ny, nz);
    normalize3(tmp);
    bindNormals[o] = tmp[0];
    bindNormals[o + 1] = tmp[1];
    bindNormals[o + 2] = tmp[2];

    const s = i * 4;
    for (let j = 0; j < 4; j++) {
      skinIndices[s + j] = readAttrComponent(skinIndex, i, j);
      skinWeights[s + j] = readAttrComponent(skinWeight, i, j);
    }
  }

  return {
    vertexCount: count,
    bindPositions,
    bindNormals,
    skinIndices,
    skinWeights,
  };
}

/**
 * Fast CPU skinning. Caller must have already updated hierarchy + skeleton.boneMatrices.
 * Order: bone blend → bindInverse → world → normalize.
 * Legacy mid-pass `_sn.normalize()` after bindInverse is omitted: it mutated an unused
 * accumulator and cannot change outputs (world uses the pre-normalize bindInverse result).
 * normalVertex restricts CPU normal work when a GPU pose supplies raster normals;
 * all positions/bounds remain exact and unrequested normal words stay untouched.
 */
export function skinVertices(
  skinData,
  boneMatrices,
  bindMatrixInverse,
  matrixWorld,
  outPos,
  outNorm,
  weightThreshold = SKIN_WEIGHT_THRESHOLD,
  captureBounds = false,
  { normalVertex = null } = {},
) {
  const {
    vertexCount,
    bindPositions,
    bindNormals,
    skinIndices,
    skinWeights,
  } = skinData;
  if (normalVertex !== null && (!Number.isSafeInteger(normalVertex)
    || normalVertex < 0 || normalVertex >= vertexCount)) throw new RangeError('CPU normal vertex');
  const bmi = bindMatrixInverse;
  const mw = matrixWorld;
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const aliasedOutputs = captureBounds && (outPos === outNorm || (ArrayBuffer.isView(outPos) && ArrayBuffer.isView(outNorm)
    && outPos.buffer === outNorm.buffer && outPos.byteOffset < outNorm.byteOffset + outNorm.byteLength
    && outNorm.byteOffset < outPos.byteOffset + outPos.byteLength));
  const measureBounds = captureBounds && !aliasedOutputs;

  for (let i = 0; i < vertexCount; i++) {
    const o = i * 3;
    const s = i * 4;
    const computeNormal = normalVertex === null || normalVertex === i;
    const px = bindPositions[o];
    const py = bindPositions[o + 1];
    const pz = bindPositions[o + 2];
    const nx = computeNormal ? bindNormals[o] : 0;
    const ny = computeNormal ? bindNormals[o + 1] : 0;
    const nz = computeNormal ? bindNormals[o + 2] : 0;

    let skx = 0;
    let sky = 0;
    let skz = 0;
    let snx = 0;
    let sny = 0;
    let snz = 0;

    for (let j = 0; j < 4; j++) {
      const w = skinWeights[s + j];
      if (w < weightThreshold) continue;
      const base = skinIndices[s + j] * 16;
      // Positions and normals share this influence's matrix loads.
      const m0 = boneMatrices[base], m1 = boneMatrices[base + 1], m2 = boneMatrices[base + 2];
      const m4 = boneMatrices[base + 4], m5 = boneMatrices[base + 5], m6 = boneMatrices[base + 6];
      const m8 = boneMatrices[base + 8], m9 = boneMatrices[base + 9], m10 = boneMatrices[base + 10];
      const bx = m0 * px + m4 * py + m8 * pz + boneMatrices[base + 12];
      const by = m1 * px + m5 * py + m9 * pz + boneMatrices[base + 13];
      const bz = m2 * px + m6 * py + m10 * pz + boneMatrices[base + 14];
      skx += bx * w;
      sky += by * w;
      skz += bz * w;
      if (computeNormal) {
        const dx = m0 * nx + m4 * ny + m8 * nz;
        const dy = m1 * nx + m5 * ny + m9 * nz;
        const dz = m2 * nx + m6 * ny + m10 * nz;
        snx += dx * w;
        sny += dy * w;
        snz += dz * w;
      }
    }

    const tbx = bmi[0] * skx + bmi[4] * sky + bmi[8] * skz + bmi[12];
    const tby = bmi[1] * skx + bmi[5] * sky + bmi[9] * skz + bmi[13];
    const tbz = bmi[2] * skx + bmi[6] * sky + bmi[10] * skz + bmi[14];

    outPos[o] = mw[0] * tbx + mw[4] * tby + mw[8] * tbz + mw[12];
    outPos[o + 1] = mw[1] * tbx + mw[5] * tby + mw[9] * tbz + mw[13];
    outPos[o + 2] = mw[2] * tbx + mw[6] * tby + mw[10] * tbz + mw[14];
    if (measureBounds) {
      // Bound the stored f32 pose, not the unrounded matrix result.
      const x = outPos[o], y = outPos[o + 1], z = outPos[o + 2];
      minX = Math.min(minX, x); minY = Math.min(minY, y); minZ = Math.min(minZ, z);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); maxZ = Math.max(maxZ, z);
    }
    if (computeNormal) {
      const tnx = bmi[0] * snx + bmi[4] * sny + bmi[8] * snz;
      const tny = bmi[1] * snx + bmi[5] * sny + bmi[9] * snz;
      const tnz = bmi[2] * snx + bmi[6] * sny + bmi[10] * snz;
      const wnx = mw[0] * tnx + mw[4] * tny + mw[8] * tnz;
      const wny = mw[1] * tnx + mw[5] * tny + mw[9] * tnz;
      const wnz = mw[2] * tnx + mw[6] * tny + mw[10] * tnz;
      // Ordinary normals need no scaled hypot; retain it for under/overflow.
      const nSquared = wnx * wnx + wny * wny + wnz * wnz;
      const nLen = nSquared > 0 && Number.isFinite(nSquared)
        ? Math.sqrt(nSquared)
        : (Math.hypot(wnx, wny, wnz) || 1);
      outNorm[o] = wnx / nLen;
      outNorm[o + 1] = wny / nLen;
      outNorm[o + 2] = wnz / nLen;
    }
  }
  if (captureBounds) {
    if (!measureBounds || ![minX,minY,minZ,maxX,maxY,maxZ].every(Number.isFinite)) return null;
    return { min: [minX,minY,minZ], max: [maxX,maxY,maxZ] };
  }
}

export function maxSkinError(aPos, aNorm, bPos, bNorm, vertexCount) {
  let maxPos = 0;
  let maxNorm = 0;
  for (let i = 0; i < vertexCount; i++) {
    const o = i * 3;
    const pd = Math.hypot(
      aPos[o] - bPos[o],
      aPos[o + 1] - bPos[o + 1],
      aPos[o + 2] - bPos[o + 2],
    );
    const nd = Math.hypot(
      aNorm[o] - bNorm[o],
      aNorm[o + 1] - bNorm[o + 1],
      aNorm[o + 2] - bNorm[o + 2],
    );
    if (pd > maxPos) maxPos = pd;
    if (nd > maxNorm) maxNorm = nd;
  }
  return { maxPos, maxNorm };
}

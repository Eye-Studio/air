export const CHARACTER_PREVIOUS_GEOMETRY_ABI = Object.freeze({ magic: 0x41504d31, version: 1,
  headerWords: 16, maxVertices: 131072, maxTriangles: 131072, maxBytes: 4 * 1024 ** 2 });

/** Previous posed positions in the CURRENT render origin, with shared original
 * indexed topology. `data` is explicitly mutable upload storage, not immutable.
 * Upload all data initially; subsequent uploads use the `uploadBytes` prefix.
 * Update before first use. The caller must snapshot/sequence queued uploads and
 * maintain pose/origin correspondence; the generation word is not attestation. */
export function createCharacterPreviousGeometry({ indices, vertexCount } = {}) {
  const abi = CHARACTER_PREVIOUS_GEOMETRY_ABI;
  if (!Number.isInteger(vertexCount) || vertexCount < 1 || vertexCount > abi.maxVertices)
    throw RangeError('Invalid previous character vertex count');
  if (!(indices instanceof Uint16Array || indices instanceof Uint32Array)
      || indices.buffer instanceof SharedArrayBuffer)
    throw TypeError('Previous character indices must be owned nonshared Uint16Array/Uint32Array');
  if (!indices.length || indices.length % 3 || indices.length / 3 > abi.maxTriangles)
    throw RangeError('Invalid previous character triangle count');
  for (const index of indices) if (index >= vertexCount) throw RangeError('Previous character index out of bounds');
  const topology = Uint32Array.from(indices), triangleCount = topology.length / 3;
  const positionsOffset = abi.headerWords, indicesOffset = positionsOffset + vertexCount * 3;
  const totalWords = indicesOffset + topology.length;
  if (totalWords * 4 > abi.maxBytes) throw RangeError('Previous character packet exceeds byte limit');
  let topologyId = Math.imul((2166136261 ^ vertexCount), 16777619) >>> 0;
  for (const index of topology) topologyId = Math.imul(topologyId ^ index, 16777619) >>> 0;
  const data = new Uint32Array(totalWords);
  const header = new Uint32Array(abi.headerWords);
  header.set([abi.magic, abi.version, vertexCount, triangleCount, positionsOffset,
    indicesOffset, totalWords, 0, topologyId]);
  data.set(header); data.set(topology, indicesOffset);
  const positionData = new Float32Array(data.buffer, positionsOffset * 4, vertexCount * 3);
  return Object.freeze({ data, topologyId, vertexCount, triangleCount, uploadBytes: indicesOffset * 4,
    update({ positions, poseGeneration } = {}) {
      if (!(positions instanceof Float32Array) || positions.buffer instanceof SharedArrayBuffer)
        throw TypeError('Previous character positions must be nonshared Float32Array');
      if (positions.length !== vertexCount * 3 || !Number.isInteger(poseGeneration)
          || poseGeneration < 0 || poseGeneration > 0xfffffffe)
        throw RangeError('Invalid previous character positions or pose generation');
      for (const value of positions) if (!Number.isFinite(value)) throw RangeError('Previous character positions must be finite');
      // TypedArray.set snapshots overlapping source ranges, preserving F32 bits.
      // Publish/reassert the complete header only after the position copy.
      positionData.set(positions);
      header[7] = poseGeneration; data.set(header);
    },
  });
}

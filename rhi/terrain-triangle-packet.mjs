/** Owned analytic triangleVertices snapshot; no GPU allocation or publication. */
export function createTerrainTrianglePacket(packed, { maxBytes } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0)
    throw RangeError('Terrain triangle packet: explicit positive safe integer maxBytes required');
  const { positions, indices, errorMeters, quantizationErrorMeters,
    constructionErrorMeters, sourceErrorMeters, linearErrorScale } = packed ?? {};
  if (!(positions instanceof Float32Array) || positions.length < 9 || positions.length % 3
      || !(indices instanceof Uint32Array) || !indices.length || indices.length % 3)
    throw TypeError('Terrain triangle packet: positions/indices must describe triangles');
  const triangleCount = indices.length / 3;
  const byteLength = triangleCount * 48;
  if (!Number.isSafeInteger(byteLength) || byteLength > maxBytes)
    throw RangeError('Terrain triangle packet: byte budget exceeded');
  if (![errorMeters, quantizationErrorMeters, constructionErrorMeters, sourceErrorMeters]
    .every(value => Number.isFinite(value) && value >= 0)
      || !Number.isFinite(linearErrorScale) || linearErrorScale < 1)
    throw RangeError('Terrain triangle packet: invalid error certificate');
  const requiredError = sourceErrorMeters * linearErrorScale
    + quantizationErrorMeters + constructionErrorMeters;
  // Three rounded arithmetic operations may differ from a rounded producer sum.
  const roundingAllowance = requiredError * (2 * Number.EPSILON);
  if (!Number.isFinite(requiredError) || requiredError - errorMeters > roundingAllowance)
    throw RangeError('Terrain triangle packet: error certificate does not contain component bound');
  for (const value of positions) if (!Number.isFinite(value))
    throw RangeError('Terrain triangle packet: nonfinite position');
  const vertexCount = positions.length / 3;
  for (const index of indices) if (index >= vertexCount)
    throw RangeError('Terrain triangle packet: index out of range');
  const data = new Float32Array(byteLength / Float32Array.BYTES_PER_ELEMENT);
  for (let i = 0; i < indices.length; i++) {
    const source = indices[i] * 3, target = i * 4;
    data[target] = positions[source];
    data[target + 1] = positions[source + 1];
    data[target + 2] = positions[source + 2];
    data[target + 3] = 1;
  }
  return Object.freeze({ data, byteLength, triangleCount, errorMeters,
    quantizationErrorMeters, constructionErrorMeters, sourceErrorMeters, linearErrorScale });
}

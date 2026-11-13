import * as f from '../world/f64-reference-interval.mjs';
const point = v => v.map(x => f.interval(x, x));
const dotLower = (a, b) => f.dot3(point(a), point(b)).min;
const squareUpper = v => f.dot3(point(v), point(v)).max;

/** Bounds EVERY convex point of the supplied triangles, not merely vertices.
 * Does not establish closed topology, radial coverage or source correspondence.
 * Numeric mesh coordinates use explicit metersPerUnit, never global positions. */
export function radialMeshEnvelope({ positions, indices }, { metersPerUnit = 1 } = {}) {
  if (!(positions instanceof Float32Array) || positions.length < 9 || positions.length % 3
    || positions.length > 393216 * 3 || !(indices instanceof Uint32Array)
    || !indices.length || indices.length % 3 || indices.length > 131072 * 3)
    throw TypeError('Bounded prepared F32 triangle mesh required');
  if (!Number.isFinite(metersPerUnit) || metersPerUnit <= 0) throw RangeError('Positive explicit unit scale required');
  for (const a of [positions, indices]) if (typeof SharedArrayBuffer !== 'undefined' && a.buffer instanceof SharedArrayBuffer)
    throw TypeError('Unshared immutable-during-call mesh required');
  for (const value of positions) if (!Number.isFinite(value) || Math.abs(value) > 65536)
    throw RangeError('Finite local mesh coordinates required');
  for (const index of indices) if (index >= positions.length / 3) throw RangeError('Triangle index out of range');
  let lower = Infinity, upper = 0, unboundedFaces = 0;
  const vertex = i => [positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2]];
  for (let i = 0; i < positions.length / 3; i++) {
    const p = vertex(i), squared = squareUpper(p);
    // Shared reference core verifies its sqrt bracket using exact dyadic squares.
    upper = Math.max(upper, f.sqrt(f.interval(0, squared)).max);
  }
  for (let t = 0; t < indices.length; t += 3) {
    const points = [vertex(indices[t]), vertex(indices[t + 1]), vertex(indices[t + 2])];
    const center = [0, 1, 2].map(k => (points[0][k] + points[1][k] + points[2][k]) / 3);
    const length = Math.hypot(...center);
    let faceLower = 0;
    if (Number.isFinite(length) && length > 0) {
      const n = center.map(v => v / length * (1 - 1e-12));
      // The norm check, not hypot accuracy, authorizes this supporting vector.
      if (squareUpper(n) <= 1) faceLower = Math.max(0, Math.min(...points.map(p => dotLower(n, p))));
    }
    if (faceLower === 0) unboundedFaces++;
    lower = Math.min(lower, faceLower);
  }
  const scale = f.interval(metersPerUnit, metersPerUnit);
  const lowerMeters = Math.max(0, f.mul(f.interval(lower, lower), scale).min);
  const upperMeters = f.mul(f.interval(upper, upper), scale).max;
  return Object.freeze({ lowerRadiusMeters: lowerMeters, upperRadiusMeters: upperMeters,
    triangleCount: indices.length / 3, unboundedFaces,
    radialCoverageCertified: false, sourceErrorCertified: false });
}

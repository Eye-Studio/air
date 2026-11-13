const scratch = new DataView(new ArrayBuffer(4));
function outwardPositive(value) {
  const rounded = Math.fround(value);
  if (!Number.isFinite(rounded) || rounded <= 0) throw RangeError('Finite positive domain extent required');
  if (rounded >= value) return rounded;
  scratch.setFloat32(0, rounded, true);
  scratch.setUint32(0, scratch.getUint32(0, true) + 1, true);
  const expanded = scratch.getFloat32(0, true);
  if (!Number.isFinite(expanded)) throw RangeError('Domain extent overflow');
  return expanded;
}

/** Encloses prepared F32 vertices in exact planes with F32 coefficients.
 * Center zero is the shared query origin, not a global planetary coordinate.
 * Convexity includes geometric triangles; shader predicates may have their own
 * conservatism requirements. No scalar/geographic replacement is certified. */
export function createStaticMeshDomain(meshes, axes) {
  if (!Array.isArray(meshes) || meshes.length < 1 || meshes.length > 64
    || !Array.isArray(axes) || axes.length !== 3) throw TypeError('Prepared meshes and three axes required');
  const basis = Array.from(axes, a => {
    if (!Array.isArray(a) || a.length !== 3 || !Array.from(a).every(Number.isFinite)) throw TypeError('Finite domain basis required');
    return a.map(Math.fround);
  });
  for (let i = 0; i < 3; i++) for (let j = i; j < 3; j++) {
    const dot = basis[i].reduce((s, v, k) => s + v * basis[j][k], 0);
    if (Math.abs(dot - (i === j ? 1 : 0)) > 2e-6) throw RangeError('Orthonormal domain basis required');
  }
  const halfExtents = [.001, .001, .001]; let vertices = 0;
  for (const mesh of Array.from(meshes)) {
    const p = mesh?.positions;
    if (!(p instanceof Float32Array) || p.length < 9 || p.length % 3
      || typeof SharedArrayBuffer !== 'undefined' && p.buffer instanceof SharedArrayBuffer)
      throw TypeError('Unshared prepared F32 positions required');
    vertices += p.length / 3;
    if (vertices > 393216) throw RangeError('Static domain vertex budget');
    for (let i = 0; i < p.length; i += 3) {
      for (let k = 0; k < 3; k++) if (!Number.isFinite(p[i + k]) || Math.abs(p[i + k]) > 65536)
        throw RangeError('Local finite position domain required');
      for (let axis = 0; axis < 3; axis++) {
        const products = basis[axis].map((v, k) => v * p[i + k]);
        const sum = products.reduce((a, b) => a + b, 0);
        const absolute = products.reduce((a, b) => a + Math.abs(b), 0);
        // Three products and two sums in binary64: reserve exceeds gamma(5).
        const upper = Math.abs(sum) + absolute * (8 * Number.EPSILON);
        halfExtents[axis] = Math.max(halfExtents[axis], upper);
      }
    }
  }
  return Object.freeze({ center: Object.freeze([0, 0, 0]),
    axes: Object.freeze(basis.map(a => Object.freeze(a))),
    halfExtents: Object.freeze(halfExtents.map(outwardPositive)), vertexCount: vertices,
    geometryModel: 'prepared-f32-triangles-in-exact-f32-planes', scalarReplacementCertified: false });
}

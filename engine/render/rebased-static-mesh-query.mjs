import { createStaticMeshQueryPacket } from './static-mesh-query-packet.mjs';

const MAX_TRIANGLES = 131072;
const BASIS_TOLERANCE = 1e-8;
const vector = (value, name) => {
  if (!Array.isArray(value) || value.length !== 3 || !Array.from(value).every(Number.isFinite))
    throw TypeError(`${name} must be a finite three-number array`);
  return Object.freeze([...value]);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const shared = array => typeof SharedArrayBuffer !== 'undefined' && array.buffer instanceof SharedArrayBuffer;

/** OFF geometry adapter, not a sampler or certificate for canonical scalar
 * relief. Positions MUST already be F64 LOCAL tangent coordinates. Axes are
 * basis columns in the query/world orientation; no global-coordinate guessing.
 * Position cast errors are observed against this F64 calculation only, excluding
 * prior source loss, F64 arithmetic error, GPU arithmetic and padded BVH bounds.
 * Returned packet/mesh arrays are caller-owned independent snapshots. Their
 * initial coordinates agree; editing either requires rebuilding publication.
 * Frame metadata and mesh envelopes are frozen, not the typed-array contents.
 */
export function createRebasedStaticMeshQuery({ meshes, anchor, axes, queryOrigin, maxLocalMeters = 65536 } = {}) {
  if (!Number.isFinite(maxLocalMeters) || maxLocalMeters <= 0 || maxLocalMeters > 65536)
    throw RangeError('maxLocalMeters must be positive and <=65536');
  const a = vector(anchor, 'anchor'), origin = vector(queryOrigin, 'queryOrigin');
  if (!Array.isArray(axes) || axes.length !== 3) throw TypeError('Three basis axes required');
  const basis = Object.freeze(Array.from(axes, (axis, i) => vector(axis, `axis${i}`)));
  for (let i = 0; i < 3; i++) {
    if (Math.abs(dot(basis[i], basis[i]) - 1) > BASIS_TOLERANCE)
      throw RangeError('Orthonormal basis required');
    for (let j = 0; j < i; j++) if (Math.abs(dot(basis[i], basis[j])) > BASIS_TOLERANCE)
      throw RangeError('Orthonormal basis required');
  }
  const cross = [basis[0][1] * basis[1][2] - basis[0][2] * basis[1][1],
    basis[0][2] * basis[1][0] - basis[0][0] * basis[1][2],
    basis[0][0] * basis[1][1] - basis[0][1] * basis[1][0]];
  if (Math.abs(dot(cross, basis[2]) - 1) > BASIS_TOLERANCE) throw RangeError('Right-handed basis required');
  const delta = a.map((value, k) => value - origin[k]);
  if (!delta.every(Number.isFinite)) throw RangeError('Finite rebased anchor required');
  if (!Array.isArray(meshes)) throw TypeError('Mesh array required');
  if (meshes.length < 1 || meshes.length > 64) throw RangeError('Expected 1..64 meshes');
  const inputs = [];
  let triangles = 0, vertices = 0;
  // Complete shape/budget admission precedes all transformed output arrays.
  for (const mesh of meshes) {
    if (!mesh || typeof mesh !== 'object') throw TypeError('Mesh object required');
    const { positions, normals, uvs, indices, materialIndex } = mesh;
    if (!(positions instanceof Float64Array) || !(normals instanceof Float32Array)
      || !(uvs instanceof Float32Array) || (!(indices instanceof Uint16Array) && !(indices instanceof Uint32Array)))
      throw TypeError('F64 local positions, F32 normals/UVs and U16/U32 indices required');
    if ([positions, normals, uvs, indices].some(shared)) throw TypeError('Shared mesh arrays are unsupported');
    if (!positions.length || positions.length % 3 || normals.length !== positions.length
      || uvs.length !== positions.length / 3 * 2 || !indices.length || indices.length % 3)
      throw RangeError('Complete vertex/triangle shapes required');
    if (!Number.isInteger(materialIndex) || materialIndex < 0 || materialIndex > 65535)
      throw RangeError('materialIndex must be integer 0..65535');
    triangles += indices.length / 3; vertices += positions.length / 3;
    if (triangles > MAX_TRIANGLES || vertices > MAX_TRIANGLES * 3) throw RangeError('Combined mesh budget exceeded');
    inputs.push({ positions, normals, uvs, indices, materialIndex });
  }
  const positionAt = (positions, i, k) => delta[k] + (basis[0][k] * positions[i]
    + basis[1][k] * positions[i + 1] + basis[2][k] * positions[i + 2]);
  let maxObservedComponentRoundingMeters = 0;
  // Validate values, transformed domain and index bounds before allocating any
  // output typed arrays. Unshared arrays cannot change concurrently here.
  for (const mesh of inputs) {
    for (let i = 0; i < mesh.positions.length; i += 3) {
      for (let k = 0; k < 3; k++) {
        if (!Number.isFinite(mesh.positions[i + k]) || !Number.isFinite(mesh.normals[i + k]))
          throw RangeError('Finite positions and normals required');
        const value = positionAt(mesh.positions, i, k), rounded = Math.fround(value);
        if (!Number.isFinite(value) || Math.abs(value) > maxLocalMeters || Math.abs(rounded) > maxLocalMeters)
          throw RangeError('Transformed position outside local query domain');
        maxObservedComponentRoundingMeters = Math.max(maxObservedComponentRoundingMeters, Math.abs(rounded - value));
      }
      if (!(Math.hypot(mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]) > 0))
        throw RangeError('Nonzero normals required');
    }
    for (const value of mesh.uvs) if (!Number.isFinite(value)) throw RangeError('Finite UVs required');
    for (const index of mesh.indices) if (index >= mesh.positions.length / 3) throw RangeError('Index out of range');
  }
  const local = inputs.map(mesh => {
    const positions = new Float32Array(mesh.positions.length), normals = new Float32Array(mesh.normals.length);
    for (let i = 0; i < positions.length; i += 3) {
      for (let k = 0; k < 3; k++) positions[i + k] = positionAt(mesh.positions, i, k);
      const n = [0, 1, 2].map(k => basis[0][k] * mesh.normals[i]
        + basis[1][k] * mesh.normals[i + 1] + basis[2][k] * mesh.normals[i + 2]);
      // Normalize in F64 before casting to avoid overflow of large finite F32
      // normals during rotation; the unchanged packet builder normalizes too.
      const length = Math.hypot(...n);
      for (let k = 0; k < 3; k++) normals[i + k] = n[k] / length;
    }
    return { positions, normals, uvs: mesh.uvs, indices: mesh.indices, materialIndex: mesh.materialIndex };
  });
  const packet = createStaticMeshQueryPacket(local);
  const preparedMeshes = Object.freeze(local.map(mesh => Object.freeze({ ...mesh,
    uvs: mesh.uvs.slice(), indices: mesh.indices.slice() })));
  return Object.freeze({ packet, meshes: preparedMeshes,
    frame: Object.freeze({ anchor: a, axes: basis, queryOrigin: origin }), maxObservedComponentRoundingMeters });
}

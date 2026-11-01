import { createTriangleBvh } from '../geometry/triangle-bvh.mjs';

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** Cook once per owned mesh generation, never per ray/frame. This describes
 * the packed triangles, NOT canonical height-field first-hit qualification.
 * Rays must be transformed to this f64 anchor before f32 GPU packing.
 */
export function createPlanetMeshRayPacket(mesh) {
  if (typeof mesh?.generation !== 'string' || !mesh.generation.trim()) {
    throw TypeError('Planet ray mesh generation required');
  }
  const anchor = mesh.anchor;
  if (!anchor || !['x', 'y', 'z'].every(axis => typeof anchor[axis] === 'number' && Number.isFinite(anchor[axis]))) {
    throw TypeError('Planet ray mesh finite anchor required');
  }
  if (!(mesh.positions instanceof Float32Array) || !(mesh.indices instanceof Uint32Array)) {
    throw TypeError('Planet ray mesh F32 positions/U32 indices required');
  }
  if (mesh.positions.length > 3 * 257 * 257) throw RangeError('Planet ray mesh vertex budget');
  for (const array of [mesh.positions, mesh.indices]) {
    if (!(array.buffer instanceof ArrayBuffer)) throw TypeError('Planet ray mesh shared buffers forbidden');
  }
  const bvh = createTriangleBvh(mesh.positions, mesh.indices);
  // No world-space transform: local geometry is retained even at planet scale.
  // Source-index coordinates are optional attributes, not geographic UVs.
  const uv = new Float32Array(mesh.positions.length / 3 * 2);
  if (mesh.sourceCoordinates !== undefined) {
    const source = mesh.sourceCoordinates;
    if (!(source instanceof Float64Array) || !(source.buffer instanceof ArrayBuffer) || source.length !== uv.length) {
      throw TypeError('Planet ray mesh source coordinate shape');
    }
    for (let i = 0; i < source.length; i++) {
      uv[i] = source[i];
      if (!Number.isFinite(source[i]) || !Number.isFinite(uv[i])) throw RangeError('Planet ray mesh source coordinate overflow');
    }
  }
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const [a, b, c] = mesh.indices.subarray(i, i + 3);
    const p = mesh.positions;
    const ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2];
    const vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
    const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx);
    if (!(area > 0) || !Number.isFinite(area)) throw RangeError('Planet ray mesh degenerate triangle');
  }
  bvh.refit(mesh.positions, uv, IDENTITY);
  return Object.freeze({
    generation: mesh.generation,
    anchor: Object.freeze({ x: anchor.x, y: anchor.y, z: anchor.z }),
    nodeCount: bvh.nodeCount,
    triangleOffset: bvh.triangleOffset,
    triCount: bvh.triCount,
    data: bvh.data,
  });
}

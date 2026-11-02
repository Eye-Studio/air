import { createTriangleBvh, MAX_TRIANGLE_BVH_TRIS } from '../geometry/triangle-bvh.mjs';
import { createPlanetMeshRayPacket } from './planet-mesh-ray-packet.mjs';

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const FLOAT_INDEX_LIMIT = 2 ** 24;
const axes = ['x', 'y', 'z'];
const roundFloat = new Float32Array(1);
const roundBits = new Uint32Array(roundFloat.buffer);
function vector(value, name) {
  if (!value || !axes.every(axis => typeof value[axis] === 'number' && Number.isFinite(value[axis]))) {
    throw TypeError('Planet ray scene finite ' + name);
  }
}
function generation(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 1024 || /[\x00-\x1f]/.test(value)) {
    throw TypeError('Planet ray scene generation');
  }
}

// Always take one representable step outwards, even when the rounded sum is
// exact. This encloses real offsetF32 + rootF32, not merely its f32 rounding.
function outward(value, up) {
  const f = roundFloat, u = roundBits;
  f[0] = value;
  if (!Number.isFinite(f[0])) throw RangeError('Planet ray scene frame bounds overflow');
  if (f[0] === 0) { u[0] = up ? 1 : 0x80000001; }
  else u[0] += (f[0] > 0) === up ? 1 : -1;
  if (!Number.isFinite(f[0])) throw RangeError('Planet ray scene outward bounds overflow');
  return f[0];
}

/** Owned BLAS packet plus camera-relative TLAS frames. Bounds describe packed
 * triangles only, not canonical terrain coverage, field accuracy or admission.
 */
export function createPlanetMeshRayScene(cover, { maxPacketBytes = 64 * 1024 * 1024 } = {}) {
  if (cover?.kind === 'air-primary-planet-cover') throw TypeError('Primary-only cover cannot build a universal ray scene');
  generation(cover?.generation);
  const sceneGeneration = cover.generation;
  if (typeof cover.radius !== 'number' || !Number.isFinite(cover.radius) || cover.radius <= 0) {
    throw RangeError('Planet ray scene radius');
  }
  if (!Number.isSafeInteger(maxPacketBytes) || maxPacketBytes < 1) throw RangeError('Planet ray scene packet budget');
  if (!Array.isArray(cover.meshes) || cover.meshes.length < 1 || cover.meshes.length > 4096) {
    throw RangeError('Planet ray scene chunk budget');
  }
  let totalFloats = 0;
  // Preflight every chunk and total storage before cooking any BLAS.
  const meshes = Array.from(cover.meshes, mesh => {
    if (mesh?.generation !== sceneGeneration) throw TypeError('Planet ray scene mixed generation');
    vector(mesh.anchor, 'anchor');
    if (!(mesh.positions instanceof Float32Array) || !(mesh.indices instanceof Uint32Array)
      || !(mesh.positions.buffer instanceof ArrayBuffer) || !(mesh.indices.buffer instanceof ArrayBuffer)
      || !mesh.positions.length || mesh.positions.length % 3 || mesh.positions.length > 3 * 257 * 257
      || !mesh.indices.length || mesh.indices.length % 3) throw TypeError('Planet ray scene mesh shape/storage');
    const triangles = mesh.indices.length / 3;
    if (triangles > MAX_TRIANGLE_BVH_TRIS) throw RangeError('Planet ray scene per-mesh triangle budget');
    totalFloats += (2 * triangles - 1) * 8 + triangles * 16;
    if (totalFloats >= FLOAT_INDEX_LIMIT || totalFloats * 4 > maxPacketBytes) {
      throw RangeError('Planet ray scene packet budget/f32 index limit');
    }
    return mesh;
  });
  const data = new Float32Array(totalFloats), chunks = [];
  let offset = 0;
  for (const mesh of meshes) {
    const packet = createPlanetMeshRayPacket(mesh);
    if (!packet.data.every(Number.isFinite)) throw RangeError('Planet ray scene nonfinite BLAS');
    const root = packet.data.slice(0, 8);
    for (let k = 0; k < 3; k++) {
      if (root[k] > root[4 + k]) throw RangeError('Planet ray scene invalid BLAS bounds');
    }
    data.set(packet.data, offset);
    chunks.push({ anchor: packet.anchor, root, nodeCount: packet.nodeCount,
      triangleBase: offset + packet.triangleOffset });
    offset += packet.data.length;
  }
  return createFrameOwner(data, chunks, sceneGeneration, cover.radius);
}

function createFrameOwner(data, chunks, sceneGeneration, radius) {
  // Frame work reads only private anchors/root bounds, never caller vertices
  // or the publicly uploadable (and intentionally mutable) concatenated data.
  const proxyIndices = Uint32Array.from({ length: chunks.length * 3 }, (_, i) => i);
  const uv = new Float32Array(chunks.length * 6);
  const positions = new Float32Array(chunks.length * 9);
  let tree = null;
  return Object.freeze({ generation: sceneGeneration, radius, chunkCount: chunks.length, data,
    exportPacket() {
      return { generation: sceneGeneration, radius, data: data.slice(), chunks: chunks.map(chunk => ({
        anchor: { ...chunk.anchor }, nodeCount: chunk.nodeCount, triangleBase: chunk.triangleBase,
      })) };
    },
    frame(camera, bodyCenter = { x: 0, y: 0, z: 0 }) {
      vector(camera, 'camera'); vector(bodyCenter, 'body center');
      const cameraBody = axes.map(axis => camera[axis] - bodyCenter[axis]);
      if (!cameraBody.every(Number.isFinite)) throw RangeError('Planet ray scene camera subtraction overflow');
      const descriptors = new Float32Array(chunks.length * 8);
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i], lo = [], hi = [];
        for (let k = 0; k < 3; k++) {
          const value = Math.fround(chunk.anchor[axes[k]] - cameraBody[k]);
          if (!Number.isFinite(value)) throw RangeError('Planet ray scene offset overflow');
          descriptors[i * 8 + k] = value;
          lo[k] = outward(value + chunk.root[k], false);
          hi[k] = outward(value + chunk.root[4 + k], true);
        }
        descriptors[i * 8 + 3] = chunk.nodeCount;
        descriptors[i * 8 + 4] = chunk.triangleBase;
        positions.set([lo[0], lo[1], lo[2], hi[0], hi[1], lo[2], hi[0], hi[1], hi[2]], i * 9);
      }
      // Camera/body translation changes bounds, not leaf ownership. Keep the
      // first valid topology and refit it instead of sorting/rebuilding per view.
      tree ??= createTriangleBvh(positions, proxyIndices);
      tree.refit(positions, uv, IDENTITY);
      const tlas = tree.data.slice(0, tree.nodeCount * 8);
      if (!tlas.every(Number.isFinite)) throw RangeError('Planet ray scene nonfinite TLAS');
      return Object.freeze({ generation: sceneGeneration, tlas, descriptors, nodeCount: tree.nodeCount });
    },
  });
}

/** Worker transfer boundary. Rehydrate frame ownership without rebuilding BLAS.
 * Validate the packed hierarchy and preserve f64 anchors (never infer them from
 * a camera-relative f32 descriptor). This is not a canonical-source error bound.
 */
export function restorePlanetMeshRayScene(packet, { maxPacketBytes = 64 * 1024 * 1024 } = {}) {
  generation(packet?.generation);
  if (!Number.isFinite(packet.radius) || packet.radius <= 0 || !Number.isSafeInteger(maxPacketBytes)
    || maxPacketBytes < 1 || !(packet.data instanceof Float32Array) || !(packet.data.buffer instanceof ArrayBuffer)
    || !packet.data.length || packet.data.length >= FLOAT_INDEX_LIMIT || packet.data.byteLength > maxPacketBytes
    || !packet.data.every(Number.isFinite) || !Array.isArray(packet.chunks)
    || packet.chunks.length < 1 || packet.chunks.length > 4096) throw TypeError('Planet ray scene transfer packet');
  const data = packet.data, chunks = [];
  let base = 0;
  for (const chunk of packet.chunks) {
    vector(chunk?.anchor, 'transfer anchor');
    const nodes = chunk.nodeCount, tris = (nodes + 1) / 2, triBase = chunk.triangleBase;
    if (!Number.isInteger(nodes) || nodes < 1 || !Number.isInteger(tris) || tris > MAX_TRIANGLE_BVH_TRIS
      || triBase !== base + nodes * 8 || triBase + tris * 16 > data.length) throw RangeError('Planet ray scene transfer range');
    const seen = new Set(), stack = [[0, nodes]];
    let visited = 0;
    while (stack.length) {
      const [node, end] = stack.pop(), at = base + node * 8;
      const escape = data[at + 3], tri = data[at + 7]; visited++;
      if (escape !== end || !Number.isInteger(end) || end <= node || end > nodes
        || ![0, 1, 2].every(k => data[at + k] <= data[at + 4 + k])) throw RangeError('Planet ray scene transfer node');
      if (tri === -1) {
        const left = node + 1, right = data[base + left * 8 + 3];
        if (left >= end || !Number.isInteger(right) || right <= left || right >= end) throw RangeError('Planet ray scene transfer topology');
        for (const child of [left, right]) for (let k = 0; k < 3; k++) {
          const c = base + child * 8;
          if (data[c + k] < data[at + k] || data[c + 4 + k] > data[at + 4 + k]) throw RangeError('Planet ray scene transfer enclosure');
        }
        stack.push([right, end], [left, right]);
      } else {
        if (!Number.isInteger(tri) || tri < 0 || tri >= tris || end !== node + 1 || seen.has(tri)) throw RangeError('Planet ray scene transfer leaf');
        seen.add(tri);
        for (let vertex = 0; vertex < 3; vertex++) for (let k = 0; k < 3; k++) {
          const value = data[triBase + tri * 16 + vertex * 3 + k];
          if (value < data[at + k] || value > data[at + 4 + k]) throw RangeError('Planet ray scene transfer triangle bound');
        }
      }
    }
    if (visited !== nodes || seen.size !== tris) throw RangeError('Planet ray scene transfer coverage');
    chunks.push({ anchor: Object.freeze({ ...chunk.anchor }), root: data.slice(base, base + 8), nodeCount: nodes, triangleBase: triBase });
    base = triBase + tris * 16;
  }
  if (base !== data.length) throw RangeError('Planet ray scene transfer trailing payload');
  return createFrameOwner(data, chunks, packet.generation, packet.radius);
}

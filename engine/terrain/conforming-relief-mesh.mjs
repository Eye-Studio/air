import { isPolynomialReliefSource } from './polynomial-relief-source.mjs';
import { createPolynomialReliefFragmentMesh } from './polynomial-relief-fragment-mesh.mjs';
import { triangulateConformingRectangles } from '../geometry/conforming-rectangles.mjs';

const RAD = Math.PI / 180;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const coordinate = (a, b, t) => t === 0 ? a : t === 1 ? b : a + (b - a) * t;

/** One owned geographic patch with shared canonical vertices across ALL source
 * fragments. Preparation-only. Disjoint source rectangles/leaves come from the
 * existing source partition and shared adaptive cooker, not caller triangles.
 */
export function createConformingReliefMesh({ source, rectangle, positionErrorMeters, maxLeaves = 32768, maxDepth = 24,
  maxVertices = 66049, maxTriangles = 131072, maxPayloadBytes = 16 * 1024 * 1024 } = {}) {
  if (!isPolynomialReliefSource(source)) throw TypeError('Owned polynomial relief source required');
  if (!finite(positionErrorMeters) || positionErrorMeters <= 0 || !Number.isInteger(maxLeaves) || maxLeaves < 1 || maxLeaves > 32768
    || !Number.isInteger(maxDepth) || maxDepth < 0 || maxDepth > 24
    || !Number.isInteger(maxVertices) || maxVertices < 1 || maxVertices > 66049
    || !Number.isInteger(maxTriangles) || maxTriangles < 1 || maxTriangles > 131072
    || !Number.isSafeInteger(maxPayloadBytes) || maxPayloadBytes < 1 || maxPayloadBytes > 128 * 1024 * 1024)
    throw RangeError('Conforming relief error/work budgets');
  const partition = source.partition(rectangle), domain = partition.rectangle;
  if (partition.generation !== source.generation) throw Error('Conforming relief generation mismatch');
  const radius = source.radius, longitudeShiftDegrees = 360 * Math.floor((domain.west + 180) / 360);
  const lon0 = domain.west + (domain.east - domain.west) / 2, lat0 = domain.south + (domain.north - domain.south) / 2;
  const anchorHeight = source.sampleHeight(lat0, lon0);
  const minimumHeight = Math.min(...partition.fragments.map(f => f.interpolation.minimumHeight));
  const maximumHeight = Math.max(...partition.fragments.map(f => f.interpolation.maximumHeight));
  if (![anchorHeight, minimumHeight, maximumHeight].every(finite) || radius + minimumHeight <= 0
    || anchorHeight < minimumHeight || anchorHeight > maximumHeight) throw RangeError('Conforming relief source radial bounds');
  const extent = (radius + maximumHeight) * ((domain.east - domain.west) + (domain.north - domain.south)) * RAD / 2
    + Math.max(Math.abs(minimumHeight - anchorHeight), Math.abs(maximumHeight - anchorHeight));
  const packingReserveMeters = Math.sqrt(3) * extent * 2 ** -24
    + 1024 * Number.EPSILON * Math.max(radius, Math.abs(minimumHeight), Math.abs(maximumHeight));
  if (!finite(packingReserveMeters) || packingReserveMeters >= positionErrorMeters) throw RangeError('Conforming relief common packing reserve exceeds target');
  const point = (lon, lat, height) => {
    const p = lat * RAD, l = (lon - longitudeShiftDegrees) * RAD, r = radius + height;
    return [r * Math.cos(p) * Math.sin(l), r * Math.sin(p), r * Math.cos(p) * Math.cos(l)];
  };
  const anchorArray = point(lon0, lat0, anchorHeight);
  const leaves = [];
  for (let i = 0; i < partition.fragments.length; i++) {
    const fragment = partition.fragments[i], r = fragment.rectangle;
    const allowance = fragment.interpolation.sourceNumeric.allowanceMeters;
    const remaining = maxLeaves - leaves.length;
    if (remaining < 1) throw RangeError('Conforming relief total leaf budget');
    // Child cook already reserves one source allowance. Reserve another for
    // canonical (rather than ideal polynomial) shared vertex sampling, plus the
    // entire common-origin packing reserve, inside the unchanged target.
    const local = createPolynomialReliefFragmentMesh(fragment, { positionErrorMeters: positionErrorMeters - packingReserveMeters - allowance,
      maxLeaves: remaining, maxDepth });
    for (const n of local.leaves) {
      const west = coordinate(r.west, r.east, n.x0 / 2), east = coordinate(r.west, r.east, n.x1 / 2);
      const north = coordinate(r.north, r.south, n.y0 / 2), south = coordinate(r.north, r.south, n.y1 / 2);
      if (!(west < east && south < north)) throw RangeError('Conforming relief parameter collapse');
      leaves.push({ minX: west, maxX: east, minY: south, maxY: north, fragmentIndex: i,
        geometricErrorMeters: n.positionErrorMeters, sourceHeightAllowanceMeters: 2 * allowance });
    }
  }
  const topology = triangulateConformingRectangles({ rectangles: leaves.map(({ minX, maxX, minY, maxY }) => ({ minX, maxX, minY, maxY })), maxVertices, maxTriangles });
  const vertexCount = topology.coordinates.length / 2;
  const payloadBytes = topology.coordinates.byteLength + topology.indices.byteLength + topology.triangleOwners.byteLength
    + topology.boundaryVertexCounts.byteLength + vertexCount * 12;
  if (payloadBytes > maxPayloadBytes) throw RangeError('Conforming relief total payload budget');
  const positions = new Float32Array(vertexCount * 3);
  let maxPackingErrorMeters = 0;
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const lon = topology.coordinates[vertex * 2], lat = topology.coordinates[vertex * 2 + 1], height = source.sampleHeight(lat, lon);
    if (!finite(height) || radius + height <= 0 || height < minimumHeight || height > maximumHeight) throw RangeError('Conforming relief canonical vertex');
    const world = point(lon, lat, height), local = world.map((v, k) => v - anchorArray[k]), packed = local.map(Math.fround);
    if (![...world, ...local, ...packed].every(finite)) throw RangeError('Conforming relief packing overflow');
    const error = Math.hypot(...packed.map((v, k) => v - local[k]));
    maxPackingErrorMeters = Math.max(maxPackingErrorMeters, error); positions.set(packed, vertex * 3);
  }
  if (maxPackingErrorMeters > packingReserveMeters) throw Error('Conforming relief packing reserve violated');
  for (let at = 0; at < topology.indices.length; at += 3) {
    const [a, b, c] = Array.from(topology.indices.subarray(at, at + 3), n => n * 3);
    const u = [0, 1, 2].map(k => positions[b + k] - positions[a + k]), v = [0, 1, 2].map(k => positions[c + k] - positions[a + k]);
    const cross = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const facing = cross.reduce((sum, value, k) => sum + value * (anchorArray[k] + positions[a + k]), 0);
    if (!(Math.hypot(...cross) > 0 && facing > 0) || !finite(facing)) throw RangeError('Conforming relief degenerate/inward packed triangle');
  }
  const boundedLeaves = Object.freeze(leaves.map(n => Object.freeze({ ...n,
    boundedPositionErrorMeters: n.geometricErrorMeters + n.sourceHeightAllowanceMeters + maxPackingErrorMeters })));
  const boundedPositionErrorMeters = Math.max(...boundedLeaves.map(n => n.boundedPositionErrorMeters));
  if (boundedPositionErrorMeters > positionErrorMeters) throw Error('Conforming relief final error target violated');
  return Object.freeze({ generation: source.generation, radius, rectangle: domain, longitudeShiftDegrees,
    anchor: Object.freeze(Object.fromEntries(['x', 'y', 'z'].map((k, i) => [k, anchorArray[i]]))), positions,
    indices: topology.indices, geographicCoordinates: topology.coordinates, triangleOwners: topology.triangleOwners,
    boundaryVertexCounts: topology.boundaryVertexCounts, leaves: boundedLeaves, fragments: partition.fragments.length,
    payloadBytes, packingReserveMeters, maxPackingErrorMeters, boundedPositionErrorMeters,
    gpuAdmitted: false, arithmeticCertified: false, visibilityCertified: false, normalsCertified: false,
    scope: 'One conforming local CPU patch; source numeric policy remains heuristic, no whole-world/GPU/ray/normal/physics/FPS admission' });
}

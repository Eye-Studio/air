import { CHARACTER_PREVIOUS_GEOMETRY_ABI as abi } from '../character/previous-geometry.mjs';

const frozenVector = v => Object.freeze(v);
function vector(v) {
  if (!Array.isArray(v) || v.length !== 3 || ![0, 1, 2].every(i => Object.hasOwn(v, i) && Number.isFinite(v[i])))
    throw TypeError('Dense finite support vector required');
  return v.slice();
}
function floatShape(v, count, stride, capacity) {
  if (!(v instanceof Float32Array) || !(v.buffer instanceof ArrayBuffer) || v.length < count * stride
      || v.length % stride || v.length > capacity * stride)
    throw TypeError('Finite nonshared packed support array required');
  return v;
}
function floats(v, count, stride, capacity) {
  floatShape(v, count, stride, capacity);
  if (!v.every(Number.isFinite)) throw TypeError('Finite nonshared packed support array required');
  return v;
}
function count(v, maximum) {
  if (!Number.isInteger(v) || v < 0 || v > maximum) throw RangeError('Packed support count');
  return v;
}
function box(min, max) {
  if (![...min, ...max].every(Number.isFinite) || min.some((v, i) => v > max[i])) throw RangeError('Support bounds overflow');
  return Object.freeze({ min: frozenVector(min), max: frozenVector(max) });
}
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const around = (p, r) => box(p.map(v => v - r), p.map(v => v + r));

/** CPU geometry/support snapshot only, not a rendered shadow, complete scene
 * attestation or portable floating-point GPU enclosure. All coordinates must
 * already use the SAME current render origin. OBB axes must be orthonormal. */
export function snapshotOpticalSceneSupport({ scene, pose, cameraPosition, headlamp } = {}) {
  if (!scene || !pose || !headlamp) throw TypeError('Complete optical support inputs required');
  const camera = vector(cameraPosition), lampPosition = vector(headlamp.position);
  if (!Number.isFinite(headlamp.radius) || headlamp.radius < 0 || !Number.isFinite(headlamp.intensity) || headlamp.intensity < 0)
    throw RangeError('Finite nonnegative headlamp required');
  const ns = count(scene.sphereCount, 32), nb = count(scene.boxCount, 32), nl = count(scene.lineLightCount, 8);
  for (const [key, n, stride, cap] of [['centers', ns, 3, 32], ['prevCenters', ns, 3, 32], ['radii', ns, 1, 32], ['emissions', ns, 1, 32],
    ['boxCenters', nb, 3, 32], ['boxAxes', nb, 9, 32], ['boxHalves', nb, 3, 32],
    ['lineLightP0', nl, 3, 8], ['lineLightP1', nl, 3, 8], ['lineLightMeta', nl, 2, 8]]) floats(scene[key], n, stride, cap);
  const raw = pose.previousGeometry?.data;
  if (!(raw instanceof Uint32Array) || !(raw.buffer instanceof ArrayBuffer) || raw.byteLength < 64 || raw.byteLength > abi.maxBytes)
    throw TypeError('Previous indexed geometry packet required');
  const data = raw.slice(), vertices = data[2], triangles = data[3], offset = data[5];
  if (data[0] !== abi.magic || data[1] !== abi.version || vertices < 1 || vertices > abi.maxVertices
      || triangles < 1 || triangles > abi.maxTriangles || data[4] !== 16 || offset !== 16 + 3 * vertices
      || data[6] !== data.length || data.length !== offset + 3 * triangles || data.slice(9, 16).some(v => v !== 0))
    throw RangeError('Previous support geometry header');
  let hash = Math.imul(2166136261 ^ vertices, 16777619) >>> 0;
  for (let i = offset; i < data.length; i++) {
    if (data[i] >= vertices) throw RangeError('Previous support geometry indices');
    hash = Math.imul(hash ^ data[i], 16777619) >>> 0;
  }
  if (hash !== data[8]) throw RangeError('Previous support topology hash');
  const previous = new Float32Array(data.buffer, 64, vertices * 3);
  const positions = floatShape(pose.currentPositions, vertices, 3, vertices), m = floats(pose.currentModelMatrix, 1, 16, 1);
  if (positions.length !== vertices * 3 || m.length !== 16 || m[3] !== 0 || m[7] !== 0 || m[11] !== 0 || m[15] !== 1)
    throw RangeError('Exact affine current posed geometry required');
  const current = new Float32Array(3);
  const previousWords = new Uint32Array(data.buffer, 64, vertices * 3);
  const currentWords = new Uint32Array(current.buffer);
  const currentMin = [Infinity, Infinity, Infinity], currentMax = [-Infinity, -Infinity, -Infinity];
  const previousMin = [Infinity, Infinity, Infinity], previousMax = [-Infinity, -Infinity, -Infinity];
  let changed = false;
  // One traversal validates local/prior values, applies the exact F32 store,
  // compares bits and encloses both poses. No full current-world array is kept.
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z))
      throw TypeError('Finite nonshared packed support array required');
    for (let axis = 0; axis < 3; axis++) {
      current[axis] = m[12 + axis] + m[axis] * x + m[4 + axis] * y + m[8 + axis] * z;
      const now = current[axis], before = previous[i + axis];
      if (!Number.isFinite(now)) throw RangeError('Current support transform overflows F32');
      if (!Number.isFinite(before)) throw RangeError('Nonfinite previous support positions');
      if (currentWords[axis] !== previousWords[i + axis]) changed = true;
      currentMin[axis] = Math.min(currentMin[axis], now); currentMax[axis] = Math.max(currentMax[axis], now);
      previousMin[axis] = Math.min(previousMin[axis], before); previousMax[axis] = Math.max(previousMax[axis], before);
    }
  }
  const character = Object.freeze({ current: box(currentMin, currentMax), previous: box(previousMin, previousMax), changed });
  const geometry = [character.current], spheres = [], lights = [], receiverPlanes = [], planeKeys = new Map();
  let planesComplete = true;
  function light(b) { if (lights.length === 16) throw RangeError('Support emitter limit 16'); lights.push(b); }
  for (let i = 0; i < ns; i++) {
    const radius = scene.radii[i], emission = scene.emissions[i];
    if (radius < 0 || emission < 0) throw RangeError('Sphere radius/emission');
    const a = around(Array.from(scene.centers.subarray(i * 3, i * 3 + 3)), radius);
    const b = around(Array.from(scene.prevCenters.subarray(i * 3, i * 3 + 3)), radius);
    spheres.push(Object.freeze({ current: a, previous: b })); geometry.push(a); if (emission > 0) light(a);
  }
  for (let i = 0; i < nb; i++) {
    const center = Array.from(scene.boxCenters.subarray(i * 3, i * 3 + 3)), half = Array.from(scene.boxHalves.subarray(i * 3, i * 3 + 3));
    const axes = [0, 1, 2].map(a => Array.from(scene.boxAxes.subarray(i * 9 + a * 3, i * 9 + a * 3 + 3)));
    if (half.some(v => v < 0) || axes.some(a => Math.abs(dot(a, a) - 1) > 1e-6)
        || Math.abs(dot(axes[0], axes[1])) > 1e-6 || Math.abs(dot(axes[0], axes[2])) > 1e-6 || Math.abs(dot(axes[1], axes[2])) > 1e-6)
      throw RangeError('Orthonormal support box axes/nonnegative half extents required');
    const normals = axes.map(axis => { const norm = Math.hypot(...axis); return axis.map(v => v / norm); });
    // Inverse of the normalized row basis: unlike summing the input axes,
    // this also encloses faces of slightly nonorthogonal packed F32 bases.
    const cofactors = [cross(normals[1], normals[2]), cross(normals[2], normals[0]), cross(normals[0], normals[1])];
    const determinant = dot(normals[0], cofactors[0]);
    const dual = cofactors.map(axis => axis.map(v => v / determinant));
    const extent = [0, 1, 2].map(c => dual.reduce((sum, axis, k) => sum + Math.abs(axis[c] * half[k]), 0));
    const slack = center.map((v, c) => 128 * Number.EPSILON * (Math.abs(v) + extent[c]) + 128 * Number.MIN_VALUE);
    geometry.push(box(center.map((v, c) => v - extent[c] - slack[c]), center.map((v, c) => v + extent[c] + slack[c])));
    for (let a = 0; a < 3; a++) for (const sign of [-1, 1]) {
      let normal = normals[a].slice();
      let constant = -dot(normal, center) - sign * half[a];
      if (normal.find(v => v !== 0) < 0) { normal = normal.map(v => -v); constant = -constant; }
      normal = normal.map(v => v === 0 ? 0 : v); if (constant === 0) constant = 0;
      if (!Number.isFinite(constant)) throw RangeError('Support plane overflow');
      const tangentAxes = [0, 1, 2].filter(axis => axis !== a);
      const corners = Array.from({ length: 4 }, (_, bits) => center.map((v, c) =>
        v + sign * half[a] * dual[a][c] + tangentAxes.reduce((sum, axis, k) =>
          sum + (bits & (1 << k) ? 1 : -1) * half[axis] * dual[axis][c], 0)));
      const domain = box([0, 1, 2].map(c => Math.min(...corners.map(p => p[c])) - slack[c]),
        [0, 1, 2].map(c => Math.max(...corners.map(p => p[c])) + slack[c]));
      const key = [...normal, constant].join(','), existing = planeKeys.get(key);
      if (existing) {
        existing.bounds = box(existing.bounds.min.map((v, c) => Math.min(v, domain.min[c])),
          existing.bounds.max.map((v, c) => Math.max(v, domain.max[c])));
      } else if (receiverPlanes.length < 32) {
        const record = { normal: frozenVector(normal), constant, bounds: domain };
        receiverPlanes.push(record); planeKeys.set(key, record);
      } else planesComplete = false;
    }
  }
  for (let i = 0; i < nl; i++) {
    const a = Array.from(scene.lineLightP0.subarray(i * 3, i * 3 + 3)), b = Array.from(scene.lineLightP1.subarray(i * 3, i * 3 + 3));
    const radius = scene.lineLightMeta[i * 2], emission = scene.lineLightMeta[i * 2 + 1];
    if (radius < 0 || emission < 0) throw RangeError('Line radius/emission');
    const bound = box(a.map((v, c) => Math.min(v, b[c]) - radius), a.map((v, c) => Math.max(v, b[c]) + radius));
    // Packet does not carry the draw-geometry flag: include every line safely.
    geometry.push(bound); if (emission > 0) light(bound);
  }
  if (headlamp.intensity > 0) light(around(lampPosition, headlamp.radius));
  const clearance = geometry.reduce((d, b) => Math.min(d, Math.hypot(...camera.map((v, c) => Math.max(b.min[c] - v, v - b.max[c], 0)))), Infinity);
  return Object.freeze({ clearance, character, spheres: Object.freeze(spheres), lights: Object.freeze(lights),
    receiverPlanes: Object.freeze(receiverPlanes.map(Object.freeze)), planesComplete });
}

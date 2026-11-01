import { CUBE_FACES, cubePoint } from './cube-sphere.mjs';

const owned = new WeakMap();
const axes = ['x', 'y', 'z'];
const finite = value => typeof value === 'number' && Number.isFinite(value);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function vector(value, name) {
  if (!value || !axes.every(axis => finite(value[axis]))) throw TypeError('Sector finite ' + name);
  return axes.map(axis => value[axis]);
}

/** Angular cube cell intersected with a radial shell, not a planar chord.
 * Heights must bound the entire canonical field in that cell, not just vertices.
 * This pure CPU primitive does not certify those source bounds, f32 arithmetic,
 * scene masks, terrain hits, LOD, resource publication or GPU performance.
 */
export function createCubeSphereSector({ cell, radius, minimumHeight, maximumHeight } = {}) {
  if (!cell || !CUBE_FACES.includes(cell.face) || !Number.isInteger(cell.level)
    || cell.level < 0 || cell.level > 30) throw RangeError('Sector cube cell');
  const count = 2 ** cell.level;
  if (![cell.x, cell.y].every(value => Number.isInteger(value) && value >= 0 && value < count)) {
    throw RangeError('Sector cube address');
  }
  if (![radius, minimumHeight, maximumHeight].every(finite) || !(radius > 0)
    || minimumHeight > maximumHeight || !(radius + minimumHeight > 0)
    || !finite(radius + maximumHeight)) throw RangeError('Sector radial domain');
  const address = Object.freeze({ face: cell.face, level: cell.level, x: cell.x, y: cell.y });
  const n = cubePoint(address.face, 0, 0);
  const u = cubePoint(address.face, 1, 0).map((value, axis) => value - n[axis]);
  const v = cubePoint(address.face, 0, 1).map((value, axis) => value - n[axis]);
  const u0 = 2 * address.x / count - 1, u1 = 2 * (address.x + 1) / count - 1;
  const v0 = 2 * address.y / count - 1, v1 = 2 * (address.y + 1) / count - 1;
  const planes = Object.freeze([
    u.map((value, axis) => value - u0 * n[axis]),
    u.map((value, axis) => u1 * n[axis] - value),
    v.map((value, axis) => value - v0 * n[axis]),
    v.map((value, axis) => v1 * n[axis] - value), n,
  ].map(plane => Object.freeze(plane)));
  // Each normalized cube coordinate is monotone in its own parameter; its
  // extrema in the other parameter occur at endpoints or zero. Corners alone
  // miss the curved face/edge bulges, including the centre of a root face.
  const us = [u0, u1, Math.max(u0, Math.min(u1, 0))];
  const vs = [v0, v1, Math.max(v0, Math.min(v1, 0))];
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (const s of us) for (const t of vs) {
    const p = cubePoint(address.face, s, t), length = Math.hypot(...p);
    for (let axis = 0; axis < 3; axis++) {
      const direction = p[axis] / length;
      const a = direction * (radius + minimumHeight), b = direction * (radius + maximumHeight);
      low[axis] = Math.min(low[axis], a, b); high[axis] = Math.max(high[axis], a, b);
    }
  }
  const paddingMeters = 32 * Number.EPSILON * (radius + maximumHeight);
  const minimum = low.map(value => value - paddingMeters), maximum = high.map(value => value + paddingMeters);
  if (![...minimum, ...maximum].every(Number.isFinite)) throw RangeError('Sector bounds arithmetic overflow');
  const bounds = Object.freeze({ min: Object.freeze(Object.fromEntries(axes.map((axis, i) => [axis, minimum[i]]))),
    max: Object.freeze(Object.fromEntries(axes.map((axis, i) => [axis, maximum[i]]))), paddingMeters });
  const sector = Object.freeze({ cell: address, radius, minimumHeight, maximumHeight,
    minimumRadius: radius + minimumHeight, maximumRadius: radius + maximumHeight, planes, bounds });
  owned.set(sector, sector);
  return sector;
}

function sphereRoots(ro, rd, a, radius) {
  const b = dot(ro, rd);
  const cross = [ro[1] * rd[2] - ro[2] * rd[1], ro[2] * rd[0] - ro[0] * rd[2], ro[0] * rd[1] - ro[1] * rd[0]];
  const perpendicular = Math.hypot(...cross) / Math.sqrt(a);
  // Avoid b*b-a*c cancellation on distant rays. Both shell boundaries use
  // the same closest-approach parameter, including an exact tangent pair.
  const discriminant = a * (radius - perpendicular) * (radius + perpendicular);
  if (![b, perpendicular, discriminant].every(Number.isFinite)) throw RangeError('Sector ray arithmetic overflow');
  if (discriminant < 0) return null;
  const center = -b / a, half = Math.sqrt(discriminant) / a;
  const first = center - half, second = center + half;
  if (![first, second].every(Number.isFinite)) throw RangeError('Sector roots overflow');
  return [Math.min(first, second), Math.max(first, second)];
}

/** Closed parameter intervals, including both sides of a shell and tangencies.
 * Body subtraction happens in f64 before geometric arithmetic. Direction need
 * not be unit length. Returned intervals are candidates, never surface hits.
 */
export function intersectCubeSphereSector(sector, { origin, direction,
  bodyCenter = { x: 0, y: 0, z: 0 }, minT = 0, maxT = 1e12 } = {}) {
  if (!owned.has(sector)) throw TypeError('Owned cube sphere sector required');
  if (![minT, maxT].every(finite) || minT < 0 || maxT < minT) throw RangeError('Sector ray interval');
  const center = vector(bodyCenter, 'body center');
  const ro = vector(origin, 'origin').map((value, axis) => value - center[axis]);
  const rd = vector(direction, 'direction'), a = dot(rd, rd);
  if (!ro.every(Number.isFinite) || !finite(a) || !(a > 0)) throw RangeError('Sector ray domain');
  const outer = sphereRoots(ro, rd, a, sector.maximumRadius);
  if (!outer) return [];
  let enter = Math.max(minT, outer[0]), exit = Math.min(maxT, outer[1]);
  if (enter > exit) return [];
  const reach = Math.max(Math.abs(enter), Math.abs(exit));
  for (const plane of sector.planes) {
    const offset = dot(plane, ro), rate = dot(plane, rd);
    if (![offset, rate].every(Number.isFinite)) throw RangeError('Sector plane arithmetic overflow');
    // Enlarge candidate intervals for dot-product rounding at shared angular
    // edges. Bound the rate error over the radial interval, not arbitrary maxT.
    const magnitude = plane.reduce((sum, value, axis) => sum + Math.abs(value * ro[axis])
      + reach * Math.abs(value * rd[axis]), 0);
    const paddedOffset = offset + 8 * Number.EPSILON * magnitude;
    if (!Number.isFinite(paddedOffset)) throw RangeError('Sector plane padding overflow');
    if (rate === 0) { if (paddedOffset < 0) return []; continue; }
    const boundary = -paddedOffset / rate;
    if (rate > 0) enter = Math.max(enter, boundary);
    else exit = Math.min(exit, boundary);
    if (enter > exit) return [];
  }
  const inner = sphereRoots(ro, rd, a, sector.minimumRadius);
  if (!inner || inner[0] === inner[1]) return [[enter, exit]];
  const result = [];
  if (enter <= inner[0]) result.push([enter, Math.min(exit, inner[0])]);
  if (exit >= inner[1]) result.push([Math.max(enter, inner[1]), exit]);
  if (result.length === 2 && result[0][1] === result[1][0]) return [[result[0][0], result[1][1]]];
  return result;
}

const rounded = new Float32Array(1), bits = new Uint32Array(rounded.buffer);
function outward32(value, upper) {
  rounded[0] = value;
  if (!Number.isFinite(rounded[0])) throw RangeError('Sector view f32 overflow');
  if (rounded[0] === 0) bits[0] = upper ? 1 : 0x80000001;
  else bits[0] += (rounded[0] > 0) === upper ? 1 : -1;
  if (!Number.isFinite(rounded[0])) throw RangeError('Sector view outward f32 overflow');
  return rounded[0];
}

/** Candidate-volume GPU descriptor. Subtract/translate in f64 before f32.
 * 48 floats: two tagged bounds, five planes, five coefficient-error vectors.
 * This owns no RHI resources and authenticates no world-source generation.
 */
export function packCubeSphereSectorView(sector, { camera, bodyCenter = { x: 0, y: 0, z: 0 } } = {}) {
  if (!owned.has(sector)) throw TypeError('Owned cube sphere sector required');
  const center = vector(bodyCenter, 'body center');
  const origin = vector(camera, 'camera').map((value, axis) => value - center[axis]);
  if (!origin.every(Number.isFinite)) throw RangeError('Sector view subtraction overflow');
  const result = new Float32Array(48);
  for (let axis = 0; axis < 3; axis++) {
    result[axis] = outward32(sector.bounds.min[axes[axis]] - origin[axis], false);
    result[4 + axis] = outward32(sector.bounds.max[axes[axis]] - origin[axis], true);
  }
  result[3] = result[7] = 1;
  sector.planes.forEach((plane, index) => {
    const offset = dot(plane, origin), start = 8 + index * 4, error = 28 + index * 4;
    for (let axis = 0; axis < 3; axis++) {
      result[start + axis] = plane[axis];
      result[error + axis] = outward32(Math.abs(plane[axis] - result[start + axis]), true);
    }
    result[start + 3] = offset;
    const dotError = 32 * Number.EPSILON * plane.reduce((sum, value, axis) => sum + Math.abs(value * origin[axis]), 0);
    result[error + 3] = outward32(Math.abs(offset - result[start + 3]) + dotError, true);
  });
  if (!result.every(Number.isFinite)) throw RangeError('Sector view descriptor overflow');
  return result;
}

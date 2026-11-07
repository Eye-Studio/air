import { bruteCharacterRay } from './helpers/character-visibility-reference.mjs';

const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
export const motionHalfStep = value => Math.max(2 ** -24, 2 ** (Math.floor(Math.log2(Math.max(Math.abs(value), 2 ** -24))) - 10));
export function projectMotionPoint(point, camera) {
  const relative = point.map((v, i) => v - camera.position[i]), z = dot(relative, camera.forward);
  if (!(z > .01)) return null;
  const scale = Math.tan(camera.fov * Math.PI / 360);
  return [.5 + dot(relative, camera.right) / (z * scale) * camera.height / camera.width,
    .5 + dot(relative, camera.up) / (z * scale) * camera.ySign];
}

/** Independent indexed-mesh surface correspondence, not the GPU BVH/packet path. */
export function previousCharacterPoint(current, previous, origin, direction) {
  const hit = bruteCharacterRay(current, origin, direction);
  if (!(hit.distance > 0)) return null;
  const ids = [0, 1, 2].map(c => current.indices[hit.triangle * 3 + c]);
  const points = ids.map(id => Array.from(current.positions.subarray(id * 3, id * 3 + 3)));
  const point = origin.map((v, i) => v + direction[i] * hit.distance);
  const e1 = points[1].map((v, i) => v - points[0][i]), e2 = points[2].map((v, i) => v - points[0][i]);
  const q = point.map((v, i) => v - points[0][i]);
  const d11 = dot(e1, e1), d12 = dot(e1, e2), d22 = dot(e2, e2), denominator = d11 * d22 - d12 * d12;
  if (!(Math.abs(denominator) > 1e-25)) return null;
  const u = (dot(q, e1) * d22 - dot(q, e2) * d12) / denominator;
  const v = (dot(q, e2) * d11 - dot(q, e1) * d12) / denominator;
  return { distance: hit.distance, triangle: hit.triangle, point: [0, 1, 2].map(c =>
    previous.positions[ids[0] * 3 + c] * (1 - u - v) + previous.positions[ids[1] * 3 + c] * u + previous.positions[ids[2] * 3 + c] * v) };
}

export function opticalSurfaceMotion({ point, previousPoint, direction, currentCamera, previousCamera, sky = false }) {
  const current = projectMotionPoint(sky ? direction : point, sky ? { ...currentCamera, position: [0, 0, 0] } : currentCamera);
  const previous = projectMotionPoint(sky ? direction : previousPoint, sky ? { ...previousCamera, position: [0, 0, 0] } : previousCamera);
  return current && previous ? [(current[0] - previous[0]) * currentCamera.width, (current[1] - previous[1]) * currentCamera.height] : null;
}

import { createProRayProjection } from './pro-ray-projection.mjs';

// Mesh vertices stay render-origin-relative; only this small view block changes.
export function packTerrainResidentView({ renderOrigin, maxOffsetErrorMeters = 1e-4,
  ...projectionOptions } = {}) {
  if ((!Array.isArray(renderOrigin) && !(renderOrigin instanceof Float64Array))
      || renderOrigin.length !== 3 || !Array.from(renderOrigin).every(Number.isFinite)
      || !(Number.isFinite(maxOffsetErrorMeters) && maxOffsetErrorMeters >= 0)) {
    throw RangeError('Resident terrain requires an f64 render origin and error budget');
  }
  const projection = createProRayProjection(projectionOptions);
  const delta = Array.from(projection.origin, (v, i) => v - renderOrigin[i]);
  const offset = new Float32Array(delta);
  const offsetErrorMeters = Math.hypot(...delta.map((v, i) => v - offset[i]));
  if (!offset.every(Number.isFinite) || !Number.isFinite(offsetErrorMeters)
      || offsetErrorMeters > maxOffsetErrorMeters) {
    throw RangeError('Resident terrain camera offset exceeds precision budget; rebase required');
  }
  const uniforms = new Float32Array(24);
  uniforms.set(projection.matrix);
  const v = projection.viewport;
  uniforms.set([v.x, v.y, v.width, v.height], 16);
  uniforms.set(offset, 20);
  return { uniforms, projection, offsetErrorMeters };
}

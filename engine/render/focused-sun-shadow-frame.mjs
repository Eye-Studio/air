import { createStaticSunShadowFrame } from './static-sun-shadow-frame.mjs';

const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
function vector(v) {
  if ((!Array.isArray(v) && !ArrayBuffer.isView(v)) || v.length !== 3
    || !Array.from(v).every(x => Number.isFinite(x) && Math.abs(x) <= 1e6))
    throw TypeError('Focused shadow requires finite mesh-local metre vec3');
  return Array.from(v);
}

/** Optional XY-only crop. bounds is the FULL caster+receiver AABB, unchanged
 * from the far fit. Interest is receiverBounds OR receiverCenter+radiusMeters.
 * Mesh origin/axes MUST stay fixed in the world, not follow the camera. The
 * grid is anchored to that fixed world point using local doubles only.
 * Compatible with createStaticSunShadowPass.encode({geometry,frame}); submit
 * ALL original geometry, not just geometry inside the receiver interest. */
export function createFocusedSunShadowFrame({ bounds, axes, worldSun, paddingMeters = 2,
  receiverBounds, receiverCenter, radiusMeters, resolution = 1024, pcfBorderTexels = 1 } = {}) {
  const far = createStaticSunShadowFrame({ bounds, axes, worldSun, paddingMeters });
  if (!Number.isInteger(resolution) || resolution < 16 || resolution > 1024)
    throw RangeError('Focused shadow resolution must be 16..1024 (at most 4 MiB depth32float)');
  if (!Number.isFinite(pcfBorderTexels) || pcfBorderTexels < 1 || pcfBorderTexels > resolution / 8)
    throw RangeError('Focused shadow PCF border must be 1..resolution/8 texels');
  if (receiverBounds && (receiverCenter !== undefined || radiusMeters !== undefined))
    throw TypeError('Choose receiverBounds OR receiverCenter+radiusMeters');
  let min, max;
  if (receiverBounds) {
    min = vector(receiverBounds.min); max = vector(receiverBounds.max);
  } else {
    const center = vector(receiverCenter);
    if (!Number.isFinite(radiusMeters) || radiusMeters <= 0 || radiusMeters > 1e4)
      throw RangeError('Focused receiver radius must be local metres in (0,10000]');
    min = center.map(v => v - radiusMeters); max = center.map(v => v + radiusMeters);
  }
  const fullMin = Array.isArray(bounds.min) || ArrayBuffer.isView(bounds.min) ? bounds.min : [bounds.min.x,bounds.min.y,bounds.min.z];
  const fullMax = Array.isArray(bounds.max) || ArrayBuffer.isView(bounds.max) ? bounds.max : [bounds.max.x,bounds.max.y,bounds.max.z];
  if (min.some((v, i) => v > max[i] || v < fullMin[i] || max[i] > fullMax[i]))
    throw RangeError('Receiver interest must be ordered and inside full caster+receiver bounds');
  const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity];
  for (let n = 0; n < 8; n++) {
    const p = min.map((v, i) => (n >> i) & 1 ? max[i] : v);
    for (let i = 0; i < 2; i++) {
      const q = dot(far.lightAxes[i], p);
      lo[i] = Math.min(lo[i], q); hi[i] = Math.max(hi[i], q);
    }
  }
  const guard = Math.max(1e-5, far.roundingGuardMeters);
  // Reserve both the complete PCF footprint and half a texel of snap travel.
  // Extents depend on interest size, never the fractional camera/grid phase.
  const extent = lo.map((v, i) => (hi[i] - v + 2 * guard)
    / (1 - 2 * (pcfBorderTexels + 0.5) / resolution));
  const texel = extent.map(v => v / resolution);
  const center = lo.map((v, i) => (Math.round((v / 2 + hi[i] / 2) / texel[i]) || 0) * texel[i]);
  const matrix = new Float32Array(far.matrix);
  for (let row = 0; row < 2; row++) {
    for (let column = 0; column < 3; column++) matrix[column * 4 + row] = 2 * far.lightAxes[row][column] / extent[row];
    matrix[12 + row] = -2 * center[row] / extent[row];
  }
  if (!matrix.every(Number.isFinite)) throw RangeError('Focused matrix packing overflow');
  return { ...far, matrix, resolution, pcfBorderTexels,
    texelSizeMeters: Object.freeze(texel), lightCenterMeters: Object.freeze(center),
    lightExtentMeters: Object.freeze(extent), depthBytes: resolution * resolution * 4 };
}

const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vector = (value, label) => {
  const result = Array.isArray(value) || ArrayBuffer.isView(value)
    ? value.length === 3 ? Array.from(value) : [] : ['x', 'y', 'z'].map(k => value?.[k]);
  if (result.length !== 3 || !result.every(Number.isFinite)) throw TypeError(`Finite shadow ${label} vec3 required`);
  return result;
};
const unit = v => { const length = Math.hypot(...v); return v.map(x => x / length); };

/** Fit a STATIC mesh-local metre AABB, not world positions. axes are the mesh's
 * right-handed world-space east/up/south basis. worldSun points TOWARD the Sun.
 * No anchor enters this calculation; receivers must use the same mesh-local frame.
 * Column-major matrix is exactly 64B, NDC XY [-1,1], WebGPU depth [0,1].
 * Sunward geometry has SMALLER depth: clear depth=1, depthCompare='less'.
 * Caller MUST disable the shadow draw/lookup when enabled=false (at/below horizon).
 * No texel snapping, cascades, resource ownership, geometry upload or shadow claim. */
export function createStaticSunShadowFrame({ bounds, axes, worldSun, paddingMeters = 2 } = {}) {
  const min = vector(bounds?.min, 'bounds.min'), max = vector(bounds?.max, 'bounds.max');
  if (min.some((v, i) => v > max[i]) || [...min, ...max].some(v => Math.abs(v) > 1e6))
    throw RangeError('Shadow bounds must be ordered local metres within +/-1e6, never global coordinates');
  if (!Array.isArray(axes) || axes.length !== 3) throw TypeError('Three shadow mesh axes required');
  axes = axes.map((v, i) => vector(v, `axis${i}`));
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    if (Math.abs(dot(axes[i], axes[j]) - Number(i === j)) > 1e-8) throw RangeError('Orthonormal shadow mesh axes required');
  if (dot(cross(axes[0], axes[1]), axes[2]) < 1 - 1e-8) throw RangeError('Right-handed shadow mesh axes required');
  const sun = vector(worldSun, 'worldSun'), sunLength = Math.hypot(...sun);
  if (!(sunLength >= 1e-12) || !Number.isFinite(sunLength)) throw RangeError('Nonzero representable shadow Sun direction required');
  if (!Number.isFinite(paddingMeters) || paddingMeters < 0 || paddingMeters > 1e4) throw RangeError('Shadow padding must be metres in [0,10000]');
  const worldDirection = sun.map(v => v / sunLength), localSun = unit(axes.map(axis => dot(axis, worldDirection)));
  const forward = localSun.map(v => -v);
  // A fixed alternate reference remains well-conditioned for a near-vertical Sun.
  const reference = Math.abs(forward[1]) > .95 ? [0, 0, 1] : [0, 1, 0];
  const right = unit(cross(reference, forward)), up = cross(forward, right), lightAxes = [right, up, forward];
  const center = min.map((v, i) => v / 2 + max[i] / 2);
  const projectedMin = [Infinity, Infinity, Infinity], projectedMax = [-Infinity, -Infinity, -Infinity];
  for (let corner = 0; corner < 8; corner++) {
    const delta = min.map((v, i) => ((corner >> i) & 1 ? max[i] : v) - center[i]);
    lightAxes.forEach((axis, i) => {
      const q = dot(axis, delta); projectedMin[i] = Math.min(projectedMin[i], q); projectedMax[i] = Math.max(projectedMax[i], q);
    });
  }
  const spans = projectedMin.map((v, i) => projectedMax[i] - v + 2 * paddingMeters);
  if (spans.some(v => !(v >= 1e-6) || !Number.isFinite(v))) throw RangeError('Shadow extent is degenerate or below one micrometre');
  // Reserve local F32 arithmetic headroom even for padding=0. This is not a
  // world-origin-dependent epsilon: all magnitudes here are mesh-local metres.
  const guard = Math.max(1e-6, ...min.map(Math.abs), ...max.map(Math.abs)) * 2 ** -19;
  const paddedMin = projectedMin.map(v => v - paddingMeters - guard);
  const range = spans.map(v => v + 2 * guard), scales = [2 / range[0], 2 / range[1], 1 / range[2]];
  const words = Array(16).fill(0);
  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 3; column++) words[column * 4 + row] = lightAxes[row][column] * scales[row];
    words[12 + row] = (-dot(lightAxes[row], center) - paddedMin[row]) * scales[row] - (row === 2 ? 0 : 1);
  }
  words[15] = 1;
  const matrix = new Float32Array(words);
  if (matrix.some((v, i) => !Number.isFinite(v) || words[i] !== 0 && (v === 0 || Math.abs(v) < 2 ** -126)))
    throw RangeError('Shadow matrix packing overflow/underflow');
  return { matrix, localSun: Object.freeze(localSun), enabled: localSun[1] > 0,
    lightAxes: Object.freeze(lightAxes.map(Object.freeze)), depthRangeMeters: range[2],
    depthScale: Math.hypot(matrix[2], matrix[6], matrix[10]), paddingMeters, roundingGuardMeters: guard };
}

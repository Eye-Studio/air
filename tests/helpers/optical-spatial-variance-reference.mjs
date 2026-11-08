/** Independent F64 weighted-online dispersion oracle. Unlike the shader's two
 * centered passes, this uses a weighted Welford recurrence over spatial means.
 * Result is an uncertainty proxy, not physical M2 or a confidence interval. */
export function opticalSpatialVarianceAt({ size, pixel, mean, m2, guide, coverage, demand, policy } = {}) {
  const dense = (a, n) => Array.isArray(a) && a.length === n && Array.from({ length: n }, (_, i) => i).every(i => Object.hasOwn(a, i));
  if (!dense(size, 2) || !size.every(v => Number.isInteger(v) && v >= 1 && v <= 16384)
    || !dense(pixel, 2) || !pixel.every((v, i) => Number.isInteger(v) && v >= 0 && v < size[i])) throw RangeError('Valid size/pixel required');
  const [width, height] = size;
  for (const a of [mean, m2, guide, coverage]) if (!(a instanceof Float32Array) || !(a.buffer instanceof ArrayBuffer) || a.length !== width * height * 4)
    throw TypeError('Exact nonshared F32 planes required');
  if (!(demand instanceof Uint32Array) || !(demand.buffer instanceof ArrayBuffer) || demand.length !== Math.ceil(width / 8) * Math.ceil(height / 8))
    throw TypeError('Exact nonshared 8x8 demand required');
  if (!(dense(policy, 4) || (policy instanceof Float32Array && policy.buffer instanceof ArrayBuffer && policy.length === 4))
    || !Array.from(policy).every(v => Number.isFinite(v) && v > 0 && v <= 16)) throw RangeError('Filter policy required');
  const zero = () => [0, 0, 0, 0], dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);
  const selected = (x, y) => (demand[Math.floor(y / 8) * Math.ceil(width / 8) + Math.floor(x / 8)] & 1) !== 0;
  const read = (x, y) => {
    const at = (y * width + x) * 4;
    const [a, b, g, c] = [mean, m2, guide, coverage].map(p => Array.from(p.subarray(at, at + 4)));
    if (![...a, ...b, ...g, ...c].every(v => Number.isFinite(v) && Math.abs(v) < 1e18)
      || !Number.isInteger(a[3]) || a[3] < 2 || a[3] > 4096 || a.slice(0, 3).some(v => Math.abs(v) > 65504)
      || b.slice(0, 3).some(v => v < 0) || b[3] < 0 || b[3] > 32 || g.slice(0, 3).some(v => Math.abs(v) > 1.0001)
      || dot(g.slice(0, 3), g.slice(0, 3)) > 1.001 || g[3] < 0 || g[3] > 60 || c.some(v => v < 0 || v > 1)) return null;
    return { color: a.slice(0, 3), count: a[3], moments: b, normal: g.slice(0, 3), depth: g[3], coverage: c };
  };
  if (!selected(...pixel)) return zero();
  const center = read(...pixel); if (!center) return zero();
  const support = Math.min(3, center.moments[3] * .5);
  if (support < 1) return center.moments.slice();
  const spread = s => s.coverage.reduce((v, p) => v + p * (1 - p), 0) / s.count;
  const kernel = [1, 6, 15, 20, 15, 6, 1];
  let weightSum = 0; const average = [0, 0, 0], dispersion = [0, 0, 0];
  for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) {
    const x = pixel[0] + dx, y = pixel[1] + dy;
    if (dx * dx + dy * dy > support * support || x < 0 || y < 0 || x >= width || y >= height || !selected(x, y)) continue;
    const other = read(x, y); if (!other || other.count !== center.count) continue;
    const ns = policy[2] + Math.max(0, 1 - dot(center.normal, center.normal)) + Math.max(0, 1 - dot(other.normal, other.normal));
    const ds = policy[3] + .03 * (center.moments[3] + other.moments[3]) + Math.sqrt(spread(center) + spread(other));
    const normalDifference = center.normal.map((v, i) => v - other.normal[i]);
    const classDifference = center.coverage.map((v, i) => v - other.coverage[i]);
    const weight = kernel[dx + 3] * kernel[dy + 3] * Math.exp(-dot(normalDifference, normalDifference) / ns)
      * Math.exp(-dot(classDifference, classDifference) / (.01 + spread(center) + spread(other)))
      * Math.exp(-Math.abs(center.depth - other.depth) / ds);
    if (!(weight > 0)) continue;
    const nextWeight = weightSum + weight;
    for (let c = 0; c < 3; c++) {
      const delta = other.color[c] - average[c], next = average[c] + delta * weight / nextWeight;
      dispersion[c] += weight * delta * (other.color[c] - next); average[c] = next;
    }
    weightSum = nextWeight;
  }
  if (!(weightSum > 0)) return zero();
  const proxy = dispersion.map((v, c) => Math.max(center.moments[c], v / weightSum * center.count * (center.count - 1)));
  return proxy.every(v => Number.isFinite(v) && v >= 0 && v < 1e18) ? [...proxy, center.moments[3]] : zero();
}

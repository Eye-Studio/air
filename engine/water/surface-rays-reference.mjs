import { packLiquidSurfaceParameters } from './surface-field.mjs';

function interval(ro, rd, min, max, start, end) {
  let lo = start, hi = end;
  for (let k = 0; k < 3; k++) {
    if (rd[k] === 0) { if (ro[k] < min[k] || ro[k] > max[k]) return null; continue; }
    const a = (min[k] - ro[k]) / rd[k], b = (max[k] - ro[k]) / rd[k];
    lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
    if (hi < lo) return null;
  }
  return [lo, hi];
}

function rootsFromSamples(values) {
  const [f0, f1, f2, f3] = values;
  const a = 4.5 * (f3 - 3 * f2 + 3 * f1 - f0);
  const b = 4.5 * (f2 - 2 * f1 + f0) - a;
  const c = 3 * (f1 - f0) - b / 3 - a / 9;
  const evalAt = u => ((a * u + b) * u + c) * u + f0;
  const scale = Math.max(...values.map(Math.abs), Math.abs(a), Math.abs(b), Math.abs(c));
  const epsilon = scale * 64 * Number.EPSILON;
  const split = [0, 1];
  if (Math.abs(a) < epsilon) {
    if (Math.abs(b) >= epsilon) split.push(-c / (2 * b));
  } else {
    const discriminant = 4 * b * b - 12 * a * c;
    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant);
      split.push((-2 * b - root) / (6 * a), (-2 * b + root) / (6 * a));
    }
  }
  const points = [...new Set(split.filter(n => n >= 0 && n <= 1))].sort((x, y) => x - y);
  const roots = [];
  for (let i = 0; i < points.length; i++) {
    const start = points[i];
    if (Math.abs(evalAt(start)) <= epsilon) roots.push(start);
    if (i === points.length - 1) continue;
    let lo = start, hi = points[i + 1], flo = evalAt(lo);
    if (flo * evalAt(hi) >= 0) continue;
    for (let iteration = 0; iteration < 50; iteration++) {
      const mid = (lo + hi) / 2, fm = evalAt(mid);
      if (flo * fm <= 0) hi = mid;
      else { lo = mid; flo = fm; }
    }
    roots.push((lo + hi) / 2);
  }
  return roots.sort((x, y) => x - y);
}

/** Offline oracle enumerates cells independently of GPU DDA; never use per pixel. */
export function intersectLiquidSurfaceReference(field, { origin, direction, tMin = 0, tMax = 10 }, { maxEvaluations = 300_000 } = {}) {
  packLiquidSurfaceParameters(field.spec, 0);
  if (![origin, direction].every(v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite))
    || !direction.some(v => v !== 0) || !Number.isFinite(tMin) || !Number.isFinite(tMax) || tMin < 0 || tMax <= tMin) throw new RangeError('invalid liquid ray');
  const { spec } = field, [nx, ny, nz] = spec.dimensions;
  const cells = (nx - 1) * (ny - 1) * (nz - 1);
  if (!Number.isSafeInteger(maxEvaluations) || maxEvaluations < cells) throw new RangeError('liquid ray reference budget');
  const point = t => origin.map((n, k) => n + direction[k] * t);
  const candidates = [];
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const index = [x, y, z], min = index.map((n, k) => spec.coordinates[k][n]), max = index.map((n, k) => spec.coordinates[k][n + 1]);
    const segment = interval(origin, direction, min, max, tMin, tMax);
    if (segment) candidates.push({ segment, index, min, max });
  }
  candidates.sort((a, b) => a.segment[0] - b.segment[0]);
  for (const { segment: [start, end], index, min, max } of candidates) {
    const evaluate = t => {
      const p = point(t), weights = p.map((n, k) => Math.max(0, Math.min(1, (n - min[k]) / (max[k] - min[k]))));
      let value = 0; const gradient = [0, 0, 0];
      for (let z = 0; z < 2; z++) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
        const bits = [x, y, z], w = bits.map((b, k) => b ? weights[k] : 1 - weights[k]);
        const density = field.nodes[(((index[2] + z) * ny + index[1] + y) * nx + index[0] + x) * 4];
        if (!Number.isFinite(density) || density < 0) throw new RangeError('invalid liquid density');
        value += density * w[0] * w[1] * w[2];
        for (let k = 0; k < 3; k++) gradient[k] += density * (bits[k] ? 1 : -1) / (max[k] - min[k]) * w[(k + 1) % 3] * w[(k + 2) % 3];
      }
      return { value, gradient };
    };
    const values = [0, 1 / 3, 2 / 3, 1].map(u => evaluate(start + u * (end - start)).value - spec.isoLevel);
    for (const u of rootsFromSamples(values)) {
      const t = start + u * (end - start), gradient = evaluate(t).gradient;
      const length = Math.hypot(...gradient);
      if (length <= 1e-12) throw new RangeError('liquid interface has undefined normal');
      const normal = gradient.map(n => -n / length);
      const incidence = normal.reduce((n, v, k) => n + v * direction[k], 0);
      return { t, normal, entering: incidence < -1e-12 * Math.hypot(...direction), valid: true, exhausted: false };
    }
  }
  return { t: -1, normal: [0, 0, 0], entering: false, valid: true, exhausted: false };
}

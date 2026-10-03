const COEFFICIENT = 315 / (64 * Math.PI);
const specifications = new WeakSet();
const f32 = Math.fround;
function requireSpec(spec) {
  if (!specifications.has(spec)) throw new TypeError('surface requires a canonical specification');
}
export const LIQUID_SURFACE_HEADER_FLOATS = 32;
export const LIQUID_SURFACE_MAX_NODES = 64 ** 3;

export function createLiquidSurfaceSpec({ min, step, dimensions, support, particleVolume,
  isoLevel = .5, bucketCount = 4096, maxVisits = 4096 } = {}) {
  const triple = (a, name, positive = false) => {
    if (!Array.isArray(a) || a.length !== 3 || Array.from(a).some(n => !Number.isFinite(n) || (positive && n <= 0))) {
      throw new RangeError(`invalid surface ${name}`);
    }
    return Object.freeze(a.map(Math.fround));
  };
  const origin = triple(min, 'min'), spacing = triple(step, 'step', true);
  if (!Array.isArray(dimensions) || dimensions.length !== 3
    || Array.from(dimensions).some(n => !Number.isInteger(n) || n < 2 || n > 64)) throw new RangeError('invalid surface dimensions');
  const dims = Object.freeze([...dimensions]), nodeCount = dims.reduce((a, b) => a * b, 1);
  if ([support, particleVolume, isoLevel].some(n => typeof n !== 'number')) throw new TypeError('surface scalars require numbers');
  const values = [support, particleVolume, isoLevel].map(Math.fround);
  if (values.some(n => !Number.isFinite(n) || n <= 0)) throw new RangeError('invalid surface scalar');
  const max = origin.map((n, k) => Math.fround(n + Math.fround(spacing[k] * (dims[k] - 1))));
  if ([...origin, ...max].some(n => !Number.isFinite(n) || Math.abs(n) > 4096)
    || spacing.some(n => !Number.isFinite(n) || n <= 0) || max.some((n, k) => n <= origin[k])) throw new RangeError('surface needs a representable local grid');
  const coordinates = origin.map((n, k) => Object.freeze(Array.from({ length: dims[k] }, (_, i) => f32(n + f32(spacing[k] * i)))));
  if (coordinates.some(axis => axis.some((n, i) => i > 0 && n <= axis[i - 1]))) throw new RangeError('surface adjacent nodes collapse in f32');
  if ([...origin, ...max].some(n => Math.abs(Math.floor(n / values[0])) > 4096)) throw new RangeError('surface hash cell exceeds local range');
  const h3 = f32(f32(values[0] * values[0]) * values[0]);
  if (!Number.isFinite(h3) || h3 <= 0 || !Number.isFinite(f32(1 / values[0]))) throw new RangeError('surface support exceeds f32 range');
  const amplitude = COEFFICIENT * values[1] / values[0] ** 3;
  if (!Number.isFinite(Math.fround(amplitude)) || Math.fround(amplitude) <= 0) throw new RangeError('surface kernel exceeds f32 range');
  const gpuAmplitude = f32(f32(f32(COEFFICIENT) * values[1]) / h3);
  const gradientBound = 6 * Math.max(amplitude, gpuAmplitude) / values[0];
  if (!Number.isFinite(gpuAmplitude) || gpuAmplitude <= 0 || !Number.isFinite(f32(gradientBound))
    || !Number.isFinite(f32(6 * Math.max(amplitude, gpuAmplitude)))) throw new RangeError('surface gradient exceeds f32 range');
  for (const [name, n, limit] of [['bucketCount', bucketCount, 65536], ['maxVisits', maxVisits, 4096]]) {
    if (!Number.isInteger(n) || n < 1 || n > limit) throw new RangeError(`invalid surface ${name}`);
  }
  const spec = Object.freeze({ min: origin, max: Object.freeze(max), step: spacing, dimensions: dims, coordinates,
    support: values[0], particleVolume: values[1], isoLevel: values[2], amplitude, gpuAmplitude, gradientBound, nodeCount, bucketCount, maxVisits });
  specifications.add(spec);
  return spec;
}

export function packLiquidSurfaceParameters(spec, count, {
  withVessel = false, fitDomain = false, growDomain = false, nodeCapacity = spec.nodeCount,
} = {}) {
  requireSpec(spec);
  if (typeof withVessel !== 'boolean') throw new TypeError('surface vessel mode requires boolean');
  if (typeof fitDomain !== 'boolean') throw new TypeError('surface domain mode requires boolean');
  if (typeof growDomain !== 'boolean') throw new TypeError('surface growth mode requires boolean');
  if (!Number.isInteger(count) || count < 0 || count > 8192) throw new RangeError('invalid surface particle count');
  if (growDomain) {
    if (!fitDomain) throw new RangeError('surface growth requires fitDomain');
    if (!Number.isInteger(nodeCapacity) || nodeCapacity < spec.nodeCount || nodeCapacity > 1048576) {
      throw new RangeError('invalid surface growth capacity');
    }
  }
  if (!Number.isFinite(f32(Math.max(spec.amplitude, spec.gpuAmplitude) * count))
    || !Number.isFinite(f32(spec.gradientBound * count))) throw new RangeError('surface aggregate exceeds f32 range');
  const words = new Uint32Array(20), floats = new Float32Array(words.buffer);
  words.set([count, spec.bucketCount, spec.maxVisits, growDomain ? nodeCapacity : spec.nodeCount]);
  floats.set([...spec.min, spec.support], 4);
  floats.set([...spec.step, spec.particleVolume], 8);
  words.set([...spec.dimensions, 0], 12);
  floats[16] = spec.isoLevel;
  floats[17] = Number(withVessel);
  floats[18] = Number(fitDomain);
  floats[19] = Number(growDomain);
  return words;
}

/** Independent all-particle CPU oracle, not the runtime GPU neighbor algorithm. */
export function reconstructLiquidSurfaceReference(positions, spec, { maxEvaluations = 2_000_000 } = {}) {
  requireSpec(spec);
  if (!(positions instanceof Float32Array) || positions.length % 4 || positions.length / 4 > 8192
    || !positions.every(Number.isFinite)) throw new TypeError('surface particles require finite local vec4 f32');
  const count = positions.length / 4;
  packLiquidSurfaceParameters(spec, count);
  if (!Number.isSafeInteger(maxEvaluations) || maxEvaluations < 0 || spec.nodeCount * count > maxEvaluations) throw new RangeError('surface reference evaluation budget');
  for (let i = 0; i < count; i++) {
    for (let k = 0; k < 3; k++) {
      const p = positions[i * 4 + k];
      if (p - spec.support < spec.min[k] || p + spec.support > spec.max[k]) throw new RangeError('surface domain would clip particle support');
      if (Math.abs(Math.floor(p / spec.support)) > 4096) throw new RangeError('surface hash cell exceeds local range');
    }
  }
  const nodes = new Float64Array(spec.nodeCount * 4);
  const [nx, ny, nz] = spec.dimensions;
  for (let z = 0; z < nz; z++) for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
    const node = [x, y, z].map((v, k) => spec.coordinates[k][v]);
    const offset = ((z * ny + y) * nx + x) * 4;
    for (let i = 0; i < count; i++) {
      const q = node.map((v, k) => (v - positions[i * 4 + k]) / spec.support);
      const r2 = q.reduce((s, v) => s + v * v, 0);
      if (r2 >= 1) continue;
      const a = 1 - r2;
      nodes[offset] += spec.amplitude * a ** 3;
      for (let k = 0; k < 3; k++) nodes[offset + 1 + k] -= 6 * spec.amplitude / spec.support * q[k] * a ** 2;
    }
  }
  const packed = new Float64Array(LIQUID_SURFACE_HEADER_FLOATS + nodes.length);
  packed.set([1, 1, nx, ny, nz, spec.isoLevel, 0, 0, ...spec.min, spec.support, ...spec.step, spec.particleVolume]);
  packed.set(nodes, LIQUID_SURFACE_HEADER_FLOATS);
  return { nodes, packed, spec };
}

/** Continuous trilinear scalar and its geometric gradient in solver-local meters. */
export function sampleLiquidSurface(field, position) {
  const { spec, nodes } = field;
  requireSpec(spec);
  if (!(nodes instanceof Float64Array || nodes instanceof Float32Array) || nodes.length !== spec.nodeCount * 4) throw new TypeError('invalid surface nodes');
  if (!Array.isArray(position) || position.length !== 3 || position.some(n => !Number.isFinite(n))) throw new RangeError('invalid surface sample');
  if (position.some((v, k) => v < spec.min[k] || v > spec.max[k])) return { inside: false, value: 0, gradient: [0, 0, 0] };
  const cell = [], t = [], widths = [];
  for (let k = 0; k < 3; k++) {
    const axis = spec.coordinates[k];
    let index = 0;
    while (index < axis.length - 2 && position[k] > axis[index + 1]) index++;
    cell[k] = index;
    widths[k] = axis[index + 1] - axis[index];
    t[k] = (position[k] - axis[index]) / widths[k];
  }
  let value = 0; const gradient = [0, 0, 0];
  for (let z = 0; z < 2; z++) for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) {
    const bits = [x, y, z], weight = bits.map((b, k) => b ? t[k] : 1 - t[k]);
    const index = (((cell[2] + z) * spec.dimensions[1] + cell[1] + y) * spec.dimensions[0] + cell[0] + x) * 4;
    const density = nodes[index];
    value += density * weight[0] * weight[1] * weight[2];
    for (let k = 0; k < 3; k++) gradient[k] += density * (bits[k] ? 1 : -1) / widths[k] * weight[(k + 1) % 3] * weight[(k + 2) % 3];
  }
  return { inside: true, value, gradient };
}

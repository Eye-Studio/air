import { packBoundaryEnergyParameters } from './boundary-energy-parameters.mjs';
import { buildBoundaryEnergyNeighborhood } from './boundary-energy-neighborhood.mjs';

const MAX_COUNT = 65536;
const MIN_NORMAL = 2 ** -126;
const ADMISSION_MARGIN = 16 * 2 ** -23;
const mul = (a, b) => Math.fround(a * b);
const div = (a, b) => Math.fround(a / b);

function activeCount(buffer, requested) {
  if (!(buffer instanceof Float32Array || buffer instanceof Float64Array) || buffer.length % 4)
    throw new TypeError('boundary GPU CSR vec4 positions');
  const count = requested ?? buffer.length / 4;
  if (!Number.isInteger(count) || count < 0 || count > MAX_COUNT || count * 4 > buffer.length)
    throw new RangeError('boundary GPU CSR count');
  return count;
}

function freezePositions(input, count) {
  const out = new Float32Array(count * 4);
  for (let i = 0; i < out.length; i++) {
    const raw = input[i], value = Math.fround(raw);
    if (!Number.isFinite(raw) || !Number.isFinite(value) || (i % 4 !== 3 && Math.abs(raw) > 4096))
      throw new RangeError('boundary GPU CSR finite local positions');
    out[i] = value;
  }
  return out;
}

/** CPU staging of immutable-use f32 inputs; NOT a realtime GPU spatial index. */
export function prepareBoundaryEnergyGpuCsr(fluidF, boundaryB, physical, options = {}) {
  const countF = activeCount(fluidF, options.countF), countB = activeCount(boundaryB, options.countB);
  if (countF + countB > MAX_COUNT) throw new RangeError('boundary GPU CSR combined count');
  const maxEdges = options.maxEdges ?? 8_000_000;
  if (!Number.isInteger(maxEdges) || maxEdges < 1 || maxEdges > 16_000_000)
    throw new RangeError('boundary GPU CSR edge budget');
  // Reuse physical scalar packing, not the old all-pairs count/work contract.
  const uniform = packBoundaryEnergyParameters(0, 0, { ...physical, maxVisits: 512 });
  const packed = new Float32Array(uniform.buffer), s = packed[4], epsilon = packed[5];
  const support = mul(3, s), h2 = mul(support, support), pi = Math.fround(Math.PI);
  const derived = [support, mul(mul(s, s), s), div(mul(mul(pi, s), s), 4),
    div(8, mul(mul(mul(pi, support), support), support)), div(8, mul(mul(pi, h2), h2)),
    mul(epsilon, epsilon)];
  // Keep admission reasoning outside subnormal/FTZ and derived-overflow domains.
  if (!derived.every(v => Number.isFinite(v) && v >= MIN_NORMAL)
    || h2 < MIN_NORMAL * 2 ** 24)
    throw new RangeError('boundary GPU CSR normal derived range');
  const F = freezePositions(fluidF, countF), B = freezePositions(boundaryB, countB);
  const admissionSupport = support * (1 + ADMISSION_MARGIN);
  const graph = buildBoundaryEnergyNeighborhood(F, B, { support: admissionSupport,
    maxEdges, maxVisits: options.maxVisits });
  uniform.set([countF, countB, maxEdges, 0]);
  const positions = Float32Array.from(graph.positions);
  return Object.freeze({ uniform, positions, offsets: graph.offsets, neighbors: graph.neighbors,
    countF, countB, kernelSupport: support, admissionSupport, visited: graph.visited });
}

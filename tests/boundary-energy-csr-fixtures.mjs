import { createBoundaryEnergyFixtures, validateBoundaryEnergyResult } from './boundary-energy-fixtures.mjs';
import { prepareBoundaryEnergyGpuCsr } from '../engine/water/boundary-energy-gpu-csr.mjs';
import { boundaryEnergyCsrReference } from './boundary-energy-csr-reference.mjs';
import { decodeGlassOpticalSnapshot } from '../engine/water/optical-snapshot.mjs';
import { stageFloorBoundarySamples } from '../engine/water/floor-boundary-samples.mjs';

const defaults = { spacing: .008, epsilon: .05, gammaFV: .0728,
  gammaFB: .031, gammaBV: .092, gammaBF: .047 };

export function createBoundaryEnergyCsrFixtures() {
  const cases = createBoundaryEnergyFixtures().map(fixture => {
    const p = new Float32Array(fixture.uniform.buffer);
    const physical = { spacing: p[4], epsilon: p[5], gammaFV: p[8],
      gammaFB: p[9], gammaBV: p[10], gammaBF: p[11] };
    const input = fixture.positions.slice(0, fixture.total * 4);
    // Invalid inputs are injected after valid staging to exercise GPU rollback.
    if (fixture.expectFailure) {
      Object.assign(physical, defaults);
      for (let i = 0; i < input.length; i++) if (!Number.isFinite(input[i])) input[i] = .007;
    }
    const stage = prepareBoundaryEnergyGpuCsr(input.slice(0, fixture.countF * 4),
      input.slice(fixture.countF * 4), physical);
    fixture.uniform[2] = fixture.name === 'visit-budget-rollback' ? 1 : stage.uniform[2];
    return { ...fixture, offsets: stage.offsets, neighbors: stage.neighbors };
  });
  const n = 700;
  const input = Float32Array.from({ length: n * 4 }, (_, i) =>
    i % 4 === 0 ? (Math.floor(i / 4) % 10) * .0007
      : i % 4 === 1 ? Math.floor(i / 40) * .0001 : 0);
  const stage = prepareBoundaryEnergyGpuCsr(input.slice(0, 350 * 4), input.slice(350 * 4), defaults);
  // The oracle evaluates physical 3*s, not the padded admission radius.
  const reference = boundaryEnergyCsrReference({ ...stage,
    positions: Float64Array.from(stage.positions), support: 3 * Math.fround(defaults.spacing) }, defaults);
  const initial = new Float32Array((n + 2) * 4).fill(7);
  const expected = initial.slice(); expected.set(reference.forces);
  const positions = new Float32Array(initial.length); positions.set(stage.positions);
  cases.push({ name: '700-dense-no-row-truncation', total: n, countF: 350, countB: 350,
    uniform: stage.uniform, positions, initial, expected,
    frozen: new Float32Array(initial.length).fill(-7), expectFailure: false,
    offsets: stage.offsets, neighbors: stage.neighbors });
  for (const [name, mutate] of [
    ['short-offsets', f => { f.offsets = f.offsets.slice(0, -1); }],
    ['bad-neighbor', f => { f.neighbors[0] = f.total; }],
    ['duplicate-neighbor', f => { f.neighbors[1] = f.neighbors[0]; }],
    ['missing-self', f => { f.neighbors[0] = 1; }],
    ['nonmonotonic-offsets', f => { f.offsets[1] = f.neighbors.length + 1; }],
  ]) {
    const base = cases[0];
    const fixture = { ...base, name, expectFailure: true, uniform: base.uniform.slice(),
      offsets: base.offsets.slice(), neighbors: base.neighbors.slice(), expected: base.frozen.slice() };
    mutate(fixture); cases.push(fixture);
  }
  return cases;
}

export function validateBoundaryEnergyCsrResult(fixture, actual, status) {
  if (!fixture.expectFailure) {
    const n = fixture.total;
    if (status[0] !== 0 || status[1] !== n || status[2] !== fixture.offsets[n] || status[3] !== n)
      throw Error(`${fixture.name}: incomplete CSR stages`);
    // This is the legacy oracle's logical pair count, not a GPU u32 counter.
    // At65536 records n*n is2^32 and must not wrap back to zero.
    status = [0, n, n * n, n];
  }
  validateBoundaryEnergyResult(fixture, actual, status);
}

export async function createCapturedBoundaryEnergyCsrFixture({ loadBytes } = {}) {
  const hash = 'fe5a1561dd01ff241d86305bf8ee454c4258d1e42126db37c9345d798edde629';
  let bytes;
  if (loadBytes) bytes = new Uint8Array(await loadBytes(hash));
  else {
    const response = await fetch(`../.air-agents/optical-snapshots/${hash}.bin`, { cache: 'no-store' });
    if (!response.ok) throw Error(`captured geometry HTTP ${response.status}`);
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    v => v.toString(16).padStart(2, '0')).join('');
  if (digest !== hash) throw Error('captured geometry hash mismatch');
  const { header, buffers } = decodeGlassOpticalSnapshot(bytes);
  const cap = new DataView(buffers.components.buffer, buffers.components.byteOffset, buffers.components.byteLength);
  const countF = cap.getUint32(4, true), floorY = cap.getFloat32(16, true);
  if (cap.getUint32(0, true) !== 2 || countF > 512 || cap.getUint32(12, true) !== 0)
    throw Error('captured geometry layout');
  const input = new Float32Array(countF * 4);
  for (let i = 0; i < countF; i++) for (let k = 0; k < 3; k++)
    input[i * 4 + k] = cap.getFloat32((i + 2) * 16 + k * 4, true);
  const boundary = stageFloorBoundarySamples(input,
    { spacing: defaults.spacing, floorY, maxSamples: 65536, maxVisits: 10000000 });
  const stage = prepareBoundaryEnergyGpuCsr(input, boundary.positions, defaults);
  const total = countF + stage.countB;
  const reference = boundaryEnergyCsrReference({ ...stage,
    positions: Float64Array.from(stage.positions), support: 3 * Math.fround(defaults.spacing) }, defaults);
  const initial = new Float32Array((total + 2) * 4).fill(7);
  const expected = initial.slice(); expected.set(reference.forces);
  const positions = new Float32Array(initial.length); positions.set(stage.positions);
  return { name: 'captured-483-fluid-full-floor', total, countF, countB: stage.countB,
    uniform: stage.uniform, positions, offsets: stage.offsets, neighbors: stage.neighbors,
    initial, frozen: new Float32Array(initial.length).fill(-7), expected, expectFailure: false,
    snapshotHash: hash, frame: header.frame };
}

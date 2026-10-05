import test from 'node:test';
import assert from 'node:assert/strict';
import { boundaryEnergyCsrReference } from './boundary-energy-csr-reference.mjs';
import { surfaceEnergyBoundaryReference } from '../engine/water/surface-energy-boundary-reference.mjs';
import { buildBoundaryEnergyNeighborhood } from '../engine/water/boundary-energy-neighborhood.mjs';

const physical = { spacing: .008, epsilon: .05, gammaFV: .072, gammaFB: .031,
  gammaBV: .092, gammaBF: .047 };
const volume = Math.fround(physical.spacing) ** 3;
const F = new Float64Array([0, .003, 0, 1, .009, .005, .001, 1]);
const B = new Float64Array([-.004, -.004, 0, 1, .004, -.004, 0, 1]);
const graph = buildBoundaryEnergyNeighborhood(F, B, { support: 3 * Math.fround(physical.spacing) });
const options = { volumesF: Float64Array.of(.7 * volume, 1.3 * volume),
  volumesB: Float64Array.of(.25 * volume, 2 * volume) };
const close = (a, b) => assert.ok(Math.abs(a - b) <= 5e-16 + Math.abs(b) * 1e-12, `${a} != ${b}`);

test('independent complete-CSR weighted oracle agrees with all-pairs energy and both gradients', () => {
  const csr = boundaryEnergyCsrReference(graph, physical, options);
  const all = surfaceEnergyBoundaryReference(F, B, { ...physical, ...options });
  close(csr.energy, all.energy);
  [...all.forceF, ...all.forceB].forEach((v, i) => close(csr.forces[i], v));
  const step = 1e-7;
  for (let i = 0; i < graph.positions.length; i++) {
    if (i % 4 === 3) continue;
    const lo = { ...graph, positions: graph.positions.slice() };
    const hi = { ...graph, positions: graph.positions.slice() };
    lo.positions[i] -= step; hi.positions[i] += step;
    const gradient = -(boundaryEnergyCsrReference(hi, physical, options).energy
      - boundaryEnergyCsrReference(lo, physical, options).energy) / (2 * step);
    assert.ok(Math.abs(gradient - csr.forces[i]) < 2e-12);
  }
});

test('weighted CSR validates separate positive normal active volume arrays', () => {
  for (const volumesB of [[], Float64Array.of(volume), Float64Array.of(0, volume),
    Float64Array.of(NaN, volume), Float64Array.of(1e-50, volume)]) {
    assert.throws(() => boundaryEnergyCsrReference(graph, physical, { volumesB }));
  }
  assert.deepEqual(boundaryEnergyCsrReference(graph, physical),
    boundaryEnergyCsrReference(graph, physical, {
      volumesF: new Float64Array(2).fill(volume), volumesB: new Float64Array(2).fill(volume),
    }));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBoundaryEnergyNeighborhood as build } from '../engine/water/boundary-energy-neighborhood.mjs';
import { stageFloorBoundarySamples as floor } from '../engine/water/floor-boundary-samples.mjs';
import { surfaceEnergyBoundaryReference as allPairs } from '../engine/water/surface-energy-boundary-reference.mjs';
import { createBoundaryEnergyFixtures } from './boundary-energy-fixtures.mjs';
import { boundaryEnergyCsrReference as evaluate } from './boundary-energy-csr-reference.mjs';

const empty = new Float64Array();
const physical = { spacing: .008, epsilon: .05, gammaFV: .0728, gammaFB: .031, gammaBV: .092, gammaBF: .047 };
const pack = points => Float64Array.from(points.flatMap(p => [...p, 0]));
const graph = (F, B, params = physical) => build(F, B, { support: 3 * Math.fround(params.spacing) });
const close = (actual, expected, tolerance = 5e-16) => assert.ok(Math.abs(actual - expected)
  <= tolerance + Math.abs(expected) * 1e-12, `${actual} != ${expected}`);

test('CSR energy, both phase forces and weights agree with bounded all-pairs reference', () => {
  for (const f of createBoundaryEnergyFixtures().filter(f => !f.expectFailure)) {
    const words = new Float32Array(f.uniform.buffer);
    const params = { spacing: words[4], epsilon: words[5],
      gammaFV: words[8], gammaFB: words[9], gammaBV: words[10], gammaBF: words[11] };
    const F = f.positions.slice(0, f.countF * 4), B = f.positions.slice(f.countF * 4, f.total * 4);
    const actual = evaluate(graph(F, B, params), params), expected = allPairs(F, B, params);
    close(actual.energy, expected.energy);
    const forces = [...expected.forceF, ...expected.forceB];
    actual.forces.forEach((v, i) => close(v, forces[i]));
    for (let i = 0; i < f.total; i++) {
      const fluid = i < f.countF, offset = fluid ? i : i - f.countF;
      close(actual.vapor[i], expected.contribution[fluid ? 'FV' : 'BV'][offset]);
      close(actual.other[i], expected.contribution[fluid ? 'FB' : 'BF'][offset]);
      close(actual.weightVapor[i], expected.weight[fluid ? 'FV' : 'BV'][offset]);
      close(actual.weightOther[i], expected.weight[fluid ? 'FB' : 'BF'][offset]);
    }
  }
});

test('fixed floor halo preserves fluid gradient and excess energy when extended', () => {
  const F = pack([[.001, .001, -.003]]), s = Math.fround(physical.spacing), h = 3 * s;
  const narrow = floor(F, { spacing: s, floorY: 0 });
  const points = [];
  for (let ix = -12; ix <= 12; ix++) for (let iy = 0; iy <= 12; iy++) for (let iz = -12; iz <= 12; iz++) {
    const p = [(ix + .5) * s, -(iy + .5) * s, (iz + .5) * s];
    if (Math.hypot(p[0] - F[0], p[1] - F[1], p[2] - F[2]) <= 3 * h) points.push(p);
  }
  const extended = pack(points);
  assert.ok(extended.length > narrow.positions.length);
  const small = evaluate(graph(F, narrow.positions), physical), large = evaluate(graph(F, extended), physical);
  for (let k = 0; k < 3; k++) close(small.forces[k], large.forces[k]);
  const smallDry = evaluate(graph(empty, narrow.positions), physical);
  const largeDry = evaluate(graph(empty, extended), physical);
  close(small.energy - smallDry.energy, large.energy - largeDry.energy);
  for (const result of [small, large]) {
    result.netForce.forEach(v => close(v, 0));
    result.torque.forEach(v => close(v, 0));
    for (let k = 0; k < 3; k++) close(result.reactionB[k], -result.reactionF[k]);
  }
  // Freeze the solid stencil during perturbation; membership is not differentiated.
  for (let k = 0; k < 3; k++) {
    const plus = F.slice(), minus = F.slice(), step = 1e-7;
    plus[k] += step; minus[k] -= step;
    const derivative = (evaluate(graph(plus, narrow.positions), physical).energy
      - evaluate(graph(minus, narrow.positions), physical).energy) / (2 * step);
    close(small.forces[k], -derivative, 3e-12);
  }
});

test('graph rows have no hidden 512-neighbor truncation', () => {
  const F = new Float64Array(700 * 4), r = graph(F, empty);
  assert.equal(r.neighbors.length, 700 * 700);
  for (let i = 0; i < 700; i++) assert.equal(r.offsets[i + 1] - r.offsets[i], 700);
  const energy = evaluate(r, physical);
  assert.equal(energy.energy, 0);
  assert.ok(energy.forces.every(v => v === 0));
});

test('asymmetric, malformed and mutable-corrupted CSR fails before energy acceptance', () => {
  const r = graph(pack([[0, 0, 0]]), pack([[.008, 0, 0]]));
  assert.throws(() => evaluate({ ...r, offsets: new Uint32Array([0, 2, 3]),
    neighbors: new Uint32Array([0, 1, 1]) }, physical), /reverse edge/);
  assert.throws(() => evaluate({ ...r, countF: .5, countB: 1.5 }, physical), /layout/);
  assert.throws(() => evaluate({ ...r, offsets: new Uint32Array([0, 5, 4]) }, physical), /row/);
  const duplicate = r.neighbors.slice(); duplicate[1] = 0;
  assert.throws(() => evaluate({ ...r, neighbors: duplicate }, physical), /neighbor order|reverse edge/);
  const nonfinite = r.positions.slice(); nonfinite[0] = NaN;
  assert.throws(() => evaluate({ ...r, positions: nonfinite }, physical), /positions/);
});

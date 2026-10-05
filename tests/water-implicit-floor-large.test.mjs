import test from 'node:test';
import assert from 'node:assert/strict';
import { implicitFloorForceReference } from '../engine/water/implicit-floor-force-reference.mjs';
import { stageFloorBoundarySamples } from '../engine/water/floor-boundary-samples.mjs';
import { buildBoundaryEnergyNeighborhood } from '../engine/water/boundary-energy-neighborhood.mjs';
import { boundaryEnergyCsrReference } from './boundary-energy-csr-reference.mjs';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { createGlassBoundaryQuadrature } from '../engine/water/glass-boundary-quadrature.mjs';

const physical = { spacing: .008, epsilon: .05, gammaFV: .072, gammaFB: .031,
  gammaBV: .092, gammaBF: .047, floorY: 0 };
const restVolume = Math.fround(physical.spacing) ** 3;
const close = (a, b) => assert.ok(Math.abs(a - b) < 5e-16 + 1e-12 * Math.abs(b), `${a} != ${b}`);

test('separated full floor exceeds old 512 oracle but retains exact weighted fluid and glass forces', () => {
  const fluid = new Float64Array([0, 0, 0, 1, 1, 0, 0, 1]);
  const body = new Float64Array([.004, -.004, .004, 1, 1.004, -.004, .004, 1]);
  const volumesF = Float64Array.of(.7 * restVolume, 1.3 * restVolume);
  const volumesB = Float64Array.of(.25 * restVolume, 2 * restVolume);
  const floor = stageFloorBoundarySamples(fluid, physical);
  assert.ok(floor.count > 512);
  const solids = new Float64Array(body.length + floor.positions.length);
  solids.set(body); solids.set(floor.positions, body.length);
  const solidVolumes = new Float64Array(solids.length / 4).fill(restVolume);
  solidVolumes.set(volumesB);
  const graph = buildBoundaryEnergyNeighborhood(fluid, solids, { support: 3 * Math.fround(physical.spacing) });
  const explicit = boundaryEnergyCsrReference(graph, physical, { volumesF, volumesB: solidVolumes });
  const local = implicitFloorForceReference(fluid, body, { ...physical, volumesF, volumesB });
  explicit.forces.slice(0, fluid.length).forEach((v, i) => close(local.forceF[i], v));
  explicit.forces.slice(fluid.length, fluid.length + body.length).forEach((v, i) => close(local.forceB[i], v));
});

test('frozen full floor energy differentiates into real fluid and glass forces', () => {
  const fluid = Float64Array.of(.001, .006, -.003, 1, 1.003, .002, .004, 1);
  const body = Float64Array.of(.004, -.004, .004, 1, 1.004, -.004, .004, 1);
  const floor = stageFloorBoundarySamples(fluid, physical);
  const solids = new Float64Array(body.length + floor.positions.length);
  solids.set(body); solids.set(floor.positions, body.length);
  const options = { volumesF: Float64Array.of(.8 * restVolume, 1.2 * restVolume),
    volumesB: Float64Array.of(.5 * restVolume, 1.7 * restVolume) };
  const solidVolumes = new Float64Array(solids.length / 4).fill(restVolume);
  solidVolumes.set(options.volumesB);
  const graph = buildBoundaryEnergyNeighborhood(fluid, solids, { support: 3 * Math.fround(physical.spacing) });
  const local = implicitFloorForceReference(fluid, body, { ...physical, ...options });
  const realForces = [...local.forceF, ...local.forceB];
  const delta = 1e-7;
  for (let i = 0; i < fluid.length + body.length; i++) {
    if (i % 4 === 3) continue;
    const hi = { ...graph, positions: graph.positions.slice() };
    const lo = { ...graph, positions: graph.positions.slice() };
    hi.positions[i] += delta; lo.positions[i] -= delta;
    const weights = { volumesF: options.volumesF, volumesB: solidVolumes };
    const force = -(boundaryEnergyCsrReference(hi, physical, weights).energy
      - boundaryEnergyCsrReference(lo, physical, weights).energy) / (2 * delta);
    assert.ok(Math.abs(realForces[i] - force) < 2e-12, `coordinate ${i}`);
  }
});

test('actual 483-particle glass seed preserves full weighted real forces', () => {
  const scene = createGlassLiquidScene();
  const quad = createGlassBoundaryQuadrature(scene.vessel, { maxStep: scene.mixedBoundary.spacing });
  assert.equal(scene.count, 483);
  assert.equal(quad.sampleCount, 631);
  const parameters = { ...scene.mixedBoundary, floorY: scene.floorY };
  const floor = stageFloorBoundarySamples(scene.positions, parameters);
  const solids = new Float64Array(quad.positions.length + floor.positions.length);
  solids.set(quad.positions); solids.set(floor.positions, quad.positions.length);
  const volumesB = new Float64Array(solids.length / 4).fill(restVolume);
  volumesB.set(quad.volumes);
  const graph = buildBoundaryEnergyNeighborhood(scene.positions, solids, {
    support: 3 * Math.fround(parameters.spacing),
  });
  const explicit = boundaryEnergyCsrReference(graph, parameters, { volumesB });
  const local = implicitFloorForceReference(scene.positions, quad.positions, {
    ...parameters, volumesB: quad.volumes,
  });
  explicit.forces.slice(0, scene.positions.length).forEach((v, i) => close(local.forceF[i], v));
  explicit.forces.slice(scene.positions.length, scene.positions.length + quad.positions.length)
    .forEach((v, i) => close(local.forceB[i], v));
  assert.ok(local.densityQueries < floor.count);
});

test('64 separated spills do not require the ordinary 16384 floor reserve', () => {
  const count = 64;
  const fluid = new Float64Array(count * 4);
  for (let i = 0; i < count; i++) fluid.set([i * 32 * Math.fround(physical.spacing), 0, 0, 1], i * 4);
  const floor = stageFloorBoundarySamples(fluid, physical);
  assert.ok(floor.count > 16384);
  const actual = implicitFloorForceReference(fluid, new Float64Array(), physical);
  const one = implicitFloorForceReference(fluid.slice(0, 4), new Float64Array(), physical);
  for (let i = 0; i < count; i++) for (let k = 0; k < 4; k++) {
    close(actual.forceF[i * 4 + k], one.forceF[k]);
  }
  assert.equal(actual.densityQueries, count * one.densityQueries);
  assert.ok(actual.densityQueries < floor.count);
});

test('original outward closed-halo rounding is preserved in real glass force', () => {
  const parameters = { ...physical, spacing: 1 };
  const fluid = Float64Array.of(.5, -6.5 - 2 ** -47, .5, 1);
  const body = Float64Array.of(.5, -.2, .5, 1);
  const floor = stageFloorBoundarySamples(fluid, parameters);
  const solids = new Float64Array(body.length + floor.positions.length);
  solids.set(body); solids.set(floor.positions, body.length);
  const graph = buildBoundaryEnergyNeighborhood(fluid, solids, { support: 3 });
  const explicit = boundaryEnergyCsrReference(graph, parameters);
  const local = implicitFloorForceReference(fluid, body, parameters);
  explicit.forces.slice(fluid.length, fluid.length + body.length)
    .forEach((v, i) => close(local.forceB[i], v));
  assert.ok(Math.hypot(...local.forceB.subarray(0, 3)) > 1e-5);
});

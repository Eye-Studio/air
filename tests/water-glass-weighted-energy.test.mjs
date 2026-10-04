import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel } from '../engine/water/vessel.mjs';
import { createGlassBoundaryQuadrature as quadrature } from '../engine/water/glass-boundary-quadrature.mjs';
import { surfaceEnergyBoundaryReference as energy } from '../engine/water/surface-energy-boundary-reference.mjs';

const physical = { spacing: .008, gammaFV: .0728, gammaFB: .031, gammaBV: .092, gammaBF: .047 };

test('complete bounded glass solid feeds separate volume weights into the conservative oracle', () => {
  const glass = createGlassVessel({ height: .06 });
  const samples = quadrature(glass);
  assert.ok(samples.sampleCount + 1 <= 512, 'bounded complete CPU oracle, never trim distant samples');
  const fluid = new Float64Array([.0255, .035, 0, 42]);
  const weighted = energy(fluid, samples.positions, { ...physical, volumesB: samples.volumes });
  const unweighted = energy(fluid, samples.positions, physical);
  assert.ok(weighted.energy > 0 && Number.isFinite(weighted.energy));
  assert.ok(Math.abs(weighted.contribution.FB[0] - unweighted.contribution.FB[0]) > .001,
    'thin cells are not full8mm fluid voxels');
  assert.ok(weighted.netForce.every(v => Math.abs(v) < 1e-15));
  assert.ok(weighted.torque.every(v => Math.abs(v) < 1e-17));
  const independentVolume = Math.PI * glass.outerRadius ** 2 * glass.height
    - Math.PI * glass.innerRadius ** 2 * (glass.height - glass.bottomThickness);
  assert.ok(Math.abs(samples.representedVolume / independentVolume - 1) < 2e-6);
});

function densityAt(samples, point, support) {
  let sum = 0;
  for (let i = 0; i < samples.sampleCount; i++) {
    const q = Math.hypot(...point.map((x, k) => samples.positions[i * 4 + k] - x)) / support;
    if (q >= 1) continue;
    const spline = q < .5 ? 1 - 6 * q * q + 6 * q ** 3 : 2 * (1 - q) ** 3;
    sum += samples.volumes[i] * 8 * spline / (Math.PI * support ** 3);
  }
  return sum;
}

test('real3mm wall kernel integral refines without multiplying represented solid volume', () => {
  const glass = createGlassVessel(), point = [.0255, .055, 0];
  const values = [.008, .004, .002, .0015].map(maxStep => {
    const samples = quadrature(glass, { maxStep });
    assert.ok(samples.volumeError / samples.analyticVolume < 2e-6);
    return densityAt(samples, point, .024);
  });
  const reference = values.at(-1);
  assert.ok(Math.abs(values[2] / reference - 1) < .01);
  assert.ok(Math.abs(values[2] - reference) < Math.abs(values[0] - reference));
  // This witness is refinement evidence, not a certified quadrature error bound.
  assert.ok(Math.abs(values[0] / reference - 1) > .01, 'retain coarse8mm error instead of claiming exact geometry');
});

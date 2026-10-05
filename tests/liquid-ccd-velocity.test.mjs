import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGlassVessel, queryVesselBoundary } from '../engine/water/vessel.mjs';
import { resolveVesselContact } from '../engine/water/contact-response.mjs';
import { stepLiquid } from '../engine/water/liquid-step.mjs';

test('density-free step preserves physical CCD terminal velocity, not average travel velocity', () => {
  const vessel = createGlassVessel();
  const start = { x: .020, y: .040, z: .012 };
  const velocity = { x: 1, y: 0, z: .2 };
  const dt = .025, radius = .001, tolerance = 1e-7;
  const contact = resolveVesselContact(vessel, { start, velocity, dt, radius, tolerance,
    maxIterations: 256, maxWork: 32768 });
  assert.equal(contact.ok, true, contact.reason);
  assert.ok(contact.contacts.length > 0);
  const project = input => {
    const output = { ...input };
    for (let iteration = 0; iteration < 32; iteration++) {
      for (const feature of ['wall', 'bottom']) {
        const boundary = queryVesselBoundary(vessel, contact.position, feature);
        if (Math.abs(boundary.distance - radius) > tolerance * 8) continue;
        const n = boundary.normal;
        const inward = output.x * n.x + output.y * n.y + output.z * n.z;
        if (inward < 0) for (const axis of ['x', 'y', 'z']) output[axis] -= inward * n[axis];
      }
    }
    return output;
  };
  const expected = project(contact.velocity);
  const wrong = project(Object.fromEntries(['x', 'y', 'z'].map(axis =>
    [axis, (contact.position[axis] - start[axis]) / dt])));
  const result = stepLiquid({ vessel, positions: new Float64Array(Object.values(start)),
    velocities: new Float64Array(Object.values(velocity)), dt, radius,
    gravity: { x: 0, y: 0, z: 0 }, particleMass: .001, restDensity: 1000,
    smoothingRadius: .02, epsilon: 1e-6, densityIterations: 0, collisionTolerance: tolerance,
    maxCollisionIterations: 256, maxCollisionWork: 32768 });
  assert.equal(result.ok, true, result.reason);
  for (const [k, axis] of ['x', 'y', 'z'].entries()) {
    assert.ok(Math.abs(result.velocities[k] - expected[axis]) < 1e-8,
      `${axis}: ${result.velocities[k]} vs CCD ${expected[axis]}`);
  }
  assert.ok(Math.abs(wrong.x - expected.x) > .01,
    'fixture must reject travel-average reconstruction even after final projection');
});

test('web and native reconstruct against post-CCD snapshots without extra storage bindings', () => {
  const source = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  const shader = source('../shaders/compute/liquid-frame.wgsl');
  assert.match(shader, /frameVelocities\[i\]\.xyz \+ \(trialPositions\[i\]\.xyz - framePositions\[i\]\.xyz\) \/ dt/);
  const web = source('../rhi/liquid-fluid-gpu.mjs');
  assert.match(web, /buffer: this\._predictionPositions/);
  assert.match(web, /buffer: this\._predictionVelocities/);
  assert.match(web, /reconstructVelocity, reconstructGroup/);
  assert.match(web, /copyBufferToBuffer\(this\._trialVelocities, 0, this\._predictionVelocities/);
  const native = source('../native/src/bin/liquid-fluid-probe.rs');
  assert.match(native, /encoder\.copy_buffer_to_buffer\(trial_v, 0, prediction_v/);
  assert.match(native, /pipes\.reconstruct,\s*groups\.reconstruct/);
});

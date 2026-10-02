import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createGlassVessel, advanceVesselPose, queryVesselBoundary } from '../../engine/water/vessel.mjs';
import { resolveVesselContact } from '../../engine/water/contact-response.mjs';
import { createVesselMotion } from '../../engine/water/vessel-motion.mjs';
import { seedVesselLiquid } from '../../engine/water/particle-seed.mjs';
import { packLiquidMotionParameters } from '../../engine/water/motion-packet.mjs';

const xyz = p => [p.x, p.y, p.z];
const quat = q => [q.x, q.y, q.z, q.w];
const vector = a => ({ x: a[0], y: a[1], z: a[2] });
const zero = { x: 0, y: 0, z: 0 };
function packedVessel(vessel) {
  const frame = pose => ({ position: vector(xyz(pose.position).map(Math.fround)),
    orientation: Object.fromEntries(['x', 'y', 'z', 'w'].map((k, i) => [k, Math.fround(quat(pose.orientation)[i])])) });
  return { ...vessel, innerRadius: Math.fround(vessel.innerRadius), outerRadius: Math.fround(vessel.outerRadius),
    height: Math.fround(vessel.height), bottomThickness: Math.fround(vessel.bottomThickness),
    previousPose: frame(vessel.previousPose), pose: frame(vessel.pose) };
}
export function makeMotionFixtures({ sequence = false } = {}) {
  function make(name, particles, { dt = .01, gravity = zero, linear = zero, angular = zero,
    radius = .001, tolerance = 1e-6, maxWork = 8192, expectFailure = false, authoredVessel } = {}) {
    const vessel = structuredClone(authoredVessel ?? createGlassVessel());
    advanceVesselPose(vessel, { linearVelocity: linear, angularVelocity: angular }, dt);
    const v = packedVessel(vessel);
    const rawParameters = [...xyz(gravity), dt, v.innerRadius, v.outerRadius, v.height, v.bottomThickness,
      radius, tolerance, Math.hypot(...xyz(angular)) * dt, 0,
      ...xyz(v.previousPose.position), 0, ...quat(v.previousPose.orientation),
      ...xyz(v.pose.position), 0, ...quat(v.pose.orientation)].map(Math.fround);
    // Invalid witnesses deliberately bypass the host guard to exercise GPU rejection.
    const parameters = expectFailure ? rawParameters : Array.from(packLiquidMotionParameters({
      vessel, dt, gravity, radius, tolerance, authoredAngularPath: Math.hypot(...xyz(angular)) * dt,
    }));
    const positions = particles.flatMap(p => [...p[0].map(Math.fround), 1]);
    const velocities = particles.flatMap(p => [...p[1].map(Math.fround), 0]);
    const outputs = [], outputVelocities = [];
    for (let i = 0; i < particles.length; i++) {
      const start = vector(positions.slice(i * 4, i * 4 + 3));
      const initial = vector(velocities.slice(i * 4, i * 4 + 3));
      const predicted = { x: initial.x + parameters[0] * parameters[3],
        y: initial.y + parameters[1] * parameters[3], z: initial.z + parameters[2] * parameters[3] };
      if (expectFailure || dt === 0) {
        outputs.push(...xyz(start), 1); outputVelocities.push(...xyz(initial), 0); continue;
      }
      const result = resolveVesselContact(v, { start, velocity: predicted, dt: parameters[3],
        radius: parameters[8], tolerance: parameters[9], maxWork: 8192 });
      if (!result.ok) throw new Error(`${name}: CPU oracle unresolved: ${result.reason}`);
      const motion = createVesselMotion(v, parameters[3]);
      const contacts = ['wall', 'bottom'].map(feature => queryVesselBoundary(v, result.position, feature))
        .filter(b => Math.abs(b.distance - parameters[8]) <= parameters[9] * 8)
        .map(b => ({ ...b, velocity: motion.boundaryVelocity(b.surfacePoint, 1) }));
      const finalVelocity = { ...result.velocity };
      for (let projection = 0; projection < 32; projection++) for (const b of contacts) {
        const inward = xyz(finalVelocity).reduce((sum, val, k) => sum + (val - xyz(b.velocity)[k]) * xyz(b.normal)[k], 0);
        if (inward < 0) for (const key of ['x', 'y', 'z']) finalVelocity[key] -= b.normal[key] * inward;
      }
      outputs.push(...xyz(result.position), 1); outputVelocities.push(...xyz(finalVelocity), 0);
    }
    return { name, parameters, limits: [particles.length, maxWork, 0, 0], positions, velocities,
      expected: [...outputs, ...outputVelocities], expectFailure, vesselFrame: v };
  }
  const fixtures = [
    make('free-gravity', [[[0, .06, 0], [0, 0, 0]]], { gravity: { x: 0, y: -9.81, z: 0 } }),
    make('paused', [[[.02, .06, 0], [.1, .2, .3]]], { dt: 0 }),
    make('paused-translation-rollback', [[[0, .06, 0], [0, 0, 0]]], { dt: 0, expectFailure: true }),
    make('paused-rotation-rollback', [[[0, .06, 0], [0, 0, 0]]], { dt: 0, expectFailure: true }),
    make('floor-rest-under-gravity', [[[0, .005, 0], [0, 0, 0]]], { gravity: { x: 0, y: -9.81, z: 0 } }),
    make('separating-floor', [[[0, .005, 0], [.1, .1, 0]]]),
    make('floor-to-inner-wall', [[[.038, .005, 0], [.2, -.1, 0]]]),
    make('raised-floor-carry', [[[0, .005, 0], [0, 0, 0]]], { linear: { x: 0, y: .01, z: 0 } }),
    make('fast-translating-wall', [[[0, .06, 0], [0, 0, 0]]], { dt: 1 / 60, linear: { x: 6, y: 0, z: 0 } }),
    make('open-mouth-spill', [[[0, .11, 0], [0, 10, 0]]]),
    make('outside-thin-wall-crossing', [[[.1, .06, 0], [-20, 0, 0]]]),
    make('rotating-floor', [[[.02, .005, 0], [0, 0, 0]]], { dt: .02, angular: { x: 0, y: 0, z: 2 } }),
    make('mixed-translation-rotation', [[[.02, .006, 0], [0, 0, 0]]],
      { dt: 1 / 60, linear: { x: .5, y: .2, z: 0 }, angular: { x: 0, y: 0, z: 2 } }),
    make('axial-spin-no-tangent-force', [[[.038, .06, 0], [.1, 0, 0]]],
      { dt: .1, angular: { x: 0, y: 10, z: 0 } }),
    make('exact-quarter-turn-bound', [[[.2, .2, .2], [0, 0, 0]]],
      { dt: .01, angular: { x: 0, y: (Math.PI / 2) / .01, z: 0 } }),
    make('initial-glass-overlap-rollback', [[[.041, .06, 0], [0, 0, 0]]], { expectFailure: true }),
    make('full-population-overlap-rollback', [[[0, .06, 0], [.1, 0, 0]], [[.041, .06, 0], [0, 0, 0]]],
      { expectFailure: true }),
    make('sweep-work-budget-rollback', [[[.1, .06, 0], [-20, 0, 0]]], { maxWork: 1, expectFailure: true }),
    make('excessive-rotation-rollback', [[[0, .06, 0], [0, 0, 0]]],
      { angular: { x: 0, y: 0, z: 200 }, expectFailure: true }),
    make('full-spin-alias-rollback', [[[0, .06, 0], [0, 0, 0]]],
      { angular: { x: Math.PI * 200, y: 0, z: 0 }, expectFailure: true }),
    make('ill-conditioned-axial-floor-rollback', [[[0, 1e6, 0], [0, -1000000.125, 0]]],
      { dt: 1, radius: .003, tolerance: .001, expectFailure: true,
        authoredVessel: createGlassVessel({ innerRadius: .1, wallThickness: .02, height: 2e6, bottomThickness: .02 }) }),
  ];
  // A true complete turn can legitimately have an exactly identity endpoint.
  // Its authored path must still be rejected, not inferred from endpoint chord.
  fixtures.find(f => f.name === 'full-spin-alias-rollback').parameters.splice(24, 4, 0, 0, 0, 1);
  fixtures.find(f => f.name === 'paused-translation-rollback').parameters[20] = 1;
  fixtures.find(f => f.name === 'paused-rotation-rollback').parameters[24] = .1;
  if (sequence) {
    let vessel = createGlassVessel();
    const seed = seedVesselLiquid({ vessel, spacing: .012, fillDepth: .032 });
    let particles = Array.from({ length: seed.particleCount }, (_, i) =>
      [[...seed.positions.slice(i * 3, i * 3 + 3)], [0, 0, 0]]);
    for (let frame = 0; frame < 30; frame++) {
      const fixture = make(`resident-moving-fill-${frame}`, particles, {
        authoredVessel: vessel, radius: seed.radius, dt: 1 / 120,
        gravity: { x: 0, y: -9.81, z: 0 }, angular: { x: 0, y: 0, z: 1 } });
      if (frame > 0) fixture.previousName = fixtures.at(-1).name;
      fixtures.push(fixture); vessel = fixture.vesselFrame;
      const offset = fixture.positions.length;
      particles = Array.from({ length: seed.particleCount }, (_, i) =>
        [fixture.expected.slice(i * 4, i * 4 + 3), fixture.expected.slice(offset + i * 4, offset + i * 4 + 3)]);
    }
  }
  return fixtures;
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (!process.argv[2]) throw new Error('output JSON path required');
  fs.writeFileSync(process.argv[2], JSON.stringify(makeMotionFixtures({ sequence: process.argv.includes('--sequence') })));
}

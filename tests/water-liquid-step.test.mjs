import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassVessel, advanceVesselPose, vesselSignedDistance, queryVesselBoundary } from '../engine/water/vessel.mjs';
import { stepLiquid } from '../engine/water/liquid-step.mjs';
import { seedVesselLiquid } from '../engine/water/particle-seed.mjs';
import { advanceLiquid } from '../engine/water/liquid-advance.mjs';

const dt = 1 / 60;
const radius = 0.001;
const h = 0.02;
const mass = 0.001;
const restDensity = 1000;
const gravity = { x: 0, y: -9.81, z: 0 };
const epsilon = 1e-6;

function pack(...xyz) {
  return new Float64Array(xyz);
}

function freezeVessel(v) {
  // External frozen snapshot: deep-copy poses so the stepper cannot mutate caller state.
  return {
    kind: v.kind,
    innerRadius: v.innerRadius,
    outerRadius: v.outerRadius,
    height: v.height,
    bottomThickness: v.bottomThickness,
    pose: {
      position: { ...v.pose.position },
      orientation: { ...v.pose.orientation },
    },
    previousPose: {
      position: { ...v.previousPose.position },
      orientation: { ...v.previousPose.orientation },
    },
    linearVelocity: { ...v.linearVelocity },
    angularVelocity: { ...v.angularVelocity },
  };
}

function baseArgs(overrides = {}) {
  const vessel = freezeVessel(createGlassVessel());
  return {
    particleMass: mass,
    restDensity,
    smoothingRadius: h,
    radius,
    gravity,
    dt,
    epsilon,
    densityIterations: 4,
    vessel,
    origin: { x: 0, y: 0, z: 0 },
    ...overrides,
  };
}

function localClearance(vessel, origin, p) {
  const localVessel = {
    ...vessel,
    pose: {
      position: {
        x: vessel.pose.position.x - origin.x,
        y: vessel.pose.position.y - origin.y,
        z: vessel.pose.position.z - origin.z,
      },
      orientation: vessel.pose.orientation,
    },
  };
  return vesselSignedDistance(localVessel, p) - radius;
}

test('does not mutate inputs and rejects invalid packed state', () => {
  const positions = pack(0, 0.05, 0);
  const velocities = pack(0, 0, 0);
  const pClone = Float64Array.from(positions);
  const vClone = Float64Array.from(velocities);
  const vessel = createGlassVessel();
  const poseBefore = structuredClone(vessel.pose);
  const result = stepLiquid(baseArgs({ positions, velocities, vessel: freezeVessel(vessel) }));
  assert.equal(result.ok, true);
  assert.deepEqual(positions, pClone);
  assert.deepEqual(velocities, vClone);
  assert.deepEqual(vessel.pose, poseBefore);
  assert.throws(() => stepLiquid(baseArgs({
    positions: pack(0, 0.05),
    velocities: pack(0, 0, 0),
  })));
  assert.throws(() => stepLiquid(baseArgs({
    positions: pack(0, 0.05, 0),
    velocities: pack(0, 0),
  })));
  assert.throws(() => stepLiquid(baseArgs({
    positions: pack(0, 0.05, 0),
    velocities: pack(0, 0, 0),
    dt: 0,
  })));
});

test('multiple fixed gravity steps settle against the solid bottom', () => {
  let positions = pack(0, 0.06, 0, 0.01, 0.07, 0, -0.01, 0.065, 0);
  let velocities = pack(0, 0, 0, 0, 0, 0, 0, 0, 0);
  const vessel = freezeVessel(createGlassVessel());
  const args = baseArgs({ vessel, densityIterations: 2 });
  for (let step = 0; step < 90; step++) {
    const out = stepLiquid({ ...args, positions, velocities });
    assert.equal(out.ok, true, out.reason);
    positions = out.positions;
    velocities = out.velocities;
    assert.equal(out.particleCount, 3);
  }
  for (let i = 0; i < 3; i++) {
    const y = positions[i * 3 + 1];
    // Bottom solid ends at bottomThickness=0.004; sphere rests near 0.004+radius.
    assert.ok(y > 0.004, `particle ${i} y=${y} fell through bottom`);
    assert.ok(y < 0.02, `particle ${i} y=${y} did not settle near bottom`);
    assert.ok(localClearance(vessel, args.origin, {
      x: positions[i * 3], y, z: positions[i * 3 + 2],
    }) >= -1e-7, `particle ${i} penetrates glass`);
  }
});

test('moving wall translation carries contact normal velocity', () => {
  const v = createGlassVessel();
  // Wall translates +X so the inner face catches a stationary interior particle.
  advanceVesselPose(v, { linearVelocity: { x: 6, y: 0, z: 0 } }, dt);
  const vessel = freezeVessel(v);
  const positions = pack(0, 0.06, 0);
  const velocities = pack(0, 0, 0);
  const out = stepLiquid(baseArgs({
    positions,
    velocities,
    vessel,
    gravity: { x: 0, y: 0, z: 0 },
    densityIterations: 0,
  }));
  assert.equal(out.ok, true, out.reason);
  assert.ok(out.contactCount >= 1);
  // Contact must continue with the moving wall, not remain on its old side.
  assert.ok(Math.abs(out.positions[0] - 0.061) < 1e-6);
  assert.ok(out.velocities[0] > 5, `vx=${out.velocities[0]} expected ~6 wall carry`);
  assert.ok(Math.abs(out.velocities[0] - 6) < 1e-6, `vx=${out.velocities[0]}`);
  assert.ok(Math.abs(out.velocities[1]) < 1e-6);
  // Next substep with frozen wall velocity advances the carried particle.
  const continued = createGlassVessel({
    position: { x: vessel.pose.position.x, y: 0, z: 0 },
  });
  advanceVesselPose(continued, { linearVelocity: { x: 6, y: 0, z: 0 } }, dt);
  const out2 = stepLiquid(baseArgs({
    positions: out.positions,
    velocities: out.velocities,
    vessel: freezeVessel(continued),
    gravity: { x: 0, y: 0, z: 0 },
    densityIterations: 0,
  }));
  assert.equal(out2.ok, true, out2.reason);
  assert.ok(out2.positions[0] > out.positions[0] + 0.05, `x=${out2.positions[0]}`);
});

test('initial bottom contact permits separation and follows a raised floor', () => {
  const positions = pack(0, .005, 0);
  const out = stepLiquid(baseArgs({ positions, velocities: pack(.1, .1, 0),
    dt: .01, gravity: { x: 0, y: 0, z: 0 }, densityIterations: 0 }));
  assert.equal(out.ok, true, out.reason);
  assert.ok(Math.abs(out.positions[0] - .001) < 1e-6);
  assert.ok(Math.abs(out.positions[1] - .006) < 1e-6);
  const vessel = createGlassVessel();
  advanceVesselPose(vessel, { linearVelocity: { x: 0, y: .01, z: 0 } }, .01);
  const lifted = stepLiquid(baseArgs({ positions, velocities: pack(0, 0, 0),
    vessel, dt: .01, gravity: { x: 0, y: 0, z: 0 }, densityIterations: 0 }));
  assert.equal(lifted.ok, true, lifted.reason);
  assert.ok(Math.abs(lifted.positions[1] - .0051) < 1e-6);
  assert.ok(lifted.velocities[1] >= .01);
});

test('bottom and wall contact both constrain reconstructed velocity', () => {
  const out = stepLiquid(baseArgs({ positions: pack(.03899, .00501, 0),
    velocities: pack(.01, -.02, 0), dt: .01, gravity: { x: 0, y: 0, z: 0 },
    densityIterations: 0 }));
  assert.equal(out.ok, true, out.reason);
  assert.ok(out.velocities[0] <= 1e-10);
  assert.ok(out.velocities[1] >= -1e-10);
});

test('open mouth spill retains every particle in the population', () => {
  const positions = pack(0, 0.11, 0);
  const velocities = pack(0, 2.5, 0);
  const out = stepLiquid(baseArgs({
    positions,
    velocities,
    gravity: { x: 0, y: 0, z: 0 },
    densityIterations: 0,
  }));
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.particleCount, 1);
  assert.ok(out.positions[1] > 0.12, `y=${out.positions[1]} should leave through mouth`);
  assert.ok(out.spilledCount >= 1);
  // No deletion / teleport collapse.
  assert.equal(out.positions.length, 3);
  assert.equal(out.velocities.length, 3);
});

test('high-velocity thin-wall crossing is blocked by CCD', () => {
  const positions = pack(0, 0.06, 0);
  const velocities = pack(80, 0, 0); // ~1.33 m/frame through 3 mm wall
  const out = stepLiquid(baseArgs({
    positions,
    velocities,
    gravity: { x: 0, y: 0, z: 0 },
    densityIterations: 0,
  }));
  assert.equal(out.ok, true, out.reason);
  assert.ok(out.positions[0] < 0.04, `x=${out.positions[0]} teleported through glass`);
  assert.ok(localClearance(freezeVessel(createGlassVessel()), { x: 0, y: 0, z: 0 }, {
    x: out.positions[0], y: out.positions[1], z: out.positions[2],
  }) >= -1e-7);
});

test('density push cannot cross glass; diagnostics match constrained positions', () => {
  // Two overlapping particles beside the inner wall: Jacobi push drives +X into glass.
  const positions = pack(0.035, 0.06, 0, 0.036, 0.06, 0);
  const velocities = pack(0, 0, 0, 0, 0, 0);
  const vessel = freezeVessel(createGlassVessel());
  const out = stepLiquid(baseArgs({
    positions,
    velocities,
    vessel,
    gravity: { x: 0, y: 0, z: 0 },
    densityIterations: 6,
    // Low rest density exaggerates compression so a correction jump is required.
    restDensity: 50,
    smoothingRadius: 0.03,
  }));
  assert.equal(out.ok, true, out.reason);
  assert.equal(out.density.diagnosticsComplete, true);
  for (let i = 0; i < 2; i++) {
    const x = out.positions[i * 3];
    assert.ok(x < 0.04 - radius + 1e-6, `particle ${i} x=${x} crossed inner wall`);
    assert.ok(localClearance(vessel, { x: 0, y: 0, z: 0 }, {
      x: out.positions[i * 3],
      y: out.positions[i * 3 + 1],
      z: out.positions[i * 3 + 2],
    }) >= -1e-7);
  }
  // Densities must be evaluated on returned positions, not a pre-collision candidate.
  assert.equal(out.density.densities.length, 2);
  assert.ok(Number.isFinite(out.density.meanDensity));
});

test('overlap and collision-budget failures roll back to the original state', () => {
  const vessel = freezeVessel(createGlassVessel());
  // Start already inside the thin wall solid.
  const positions = pack(0.041, 0.06, 0);
  const velocities = pack(0, 0, 0);
  const overlap = stepLiquid(baseArgs({
    positions,
    velocities,
    vessel,
    gravity: { x: 0, y: 0, z: 0 },
    densityIterations: 0,
  }));
  assert.equal(overlap.ok, false);
  assert.equal(overlap.reason, 'overlap');
  assert.equal(overlap.retrySubstep, false);
  assert.deepEqual(overlap.positions, positions);
  assert.deepEqual(overlap.velocities, velocities);

  const budget = stepLiquid(baseArgs({
    positions: pack(0, 0.06, 0),
    velocities: pack(40, 0, 0),
    vessel: freezeVessel(createGlassVessel()),
    gravity: { x: 0, y: 0, z: 0 },
    densityIterations: 0,
    maxCollisionWork: 1,
  }));
  assert.equal(budget.ok, false);
  assert.match(budget.reason, /unresolved|budget/);
  assert.equal(budget.retrySubstep, true);
  assert.deepEqual(budget.positions, pack(0, 0.06, 0));
  assert.deepEqual(budget.velocities, pack(40, 0, 0));
});

test('actual 276-particle rest fill advances 60 steps without loss or glass penetration', () => {
  const vessel = createGlassVessel();
  const seed = seedVesselLiquid({ vessel, spacing: .008, fillDepth: .032 });
  let { positions, velocities } = seed;
  for (let frame = 0; frame < 60; frame++) {
    const out = stepLiquid(baseArgs({ positions, velocities, vessel, dt: 1 / 120,
      radius: seed.radius, particleMass: seed.particleMass,
      smoothingRadius: .016, densityIterations: 4 }));
    assert.equal(out.ok, true, `frame ${frame}: ${out.reason}`);
    assert.equal(out.particleCount, seed.particleCount);
    ({ positions, velocities } = out);
    assert.equal(out.density.diagnosticsComplete, true);
    for (let i = 0; i < positions.length; i += 3) {
      assert.ok(vesselSignedDistance(vessel, { x: positions[i], y: positions[i + 1],
        z: positions[i + 2] }) >= seed.radius - 1e-7);
    }
  }
  assert.equal(seed.particleCount, 276);
  assert.ok(velocities.every(Number.isFinite));
});

test('50-particle liquid follows a quarter-radian tilt with correct final contact velocity', () => {
  const vessel = createGlassVessel();
  const seed = seedVesselLiquid({ vessel, spacing: .012, fillDepth: .032 });
  let { positions, velocities } = seed;
  for (let frame = 0; frame < 30; frame++) {
    advanceVesselPose(vessel, { angularVelocity: { x: 0, y: 0, z: 1 } }, 1 / 120);
    const out = advanceLiquid(baseArgs({ positions, velocities, vessel, dt: 1 / 120,
      radius: seed.radius, particleMass: seed.particleMass,
      smoothingRadius: .024, densityIterations: 4 }));
    assert.equal(out.ok, true, `frame ${frame}: ${out.reason}`);
    assert.equal(out.particleCount, 50);
    ({ positions, velocities } = out);
    for (let i = 0; i < positions.length; i += 3) {
      const b = queryVesselBoundary(vessel, { x: positions[i], y: positions[i + 1], z: positions[i + 2] });
      assert.ok(b.distance >= seed.radius - 1e-7);
      if (b.distance - seed.radius < 8e-7) {
        const inward = (velocities[i] - b.velocity.x) * b.normal.x
          + (velocities[i + 1] - b.velocity.y) * b.normal.y
          + (velocities[i + 2] - b.velocity.z) * b.normal.z;
        assert.ok(inward >= -1e-9, `frame ${frame} particle ${i / 3}: ${inward}`);
      }
    }
  }
  assert.ok(Math.abs(vessel.pose.orientation.z - Math.sin(.125)) < 1e-12);
});

test('frictionless axial spin neither injects tangent velocity nor burns rotating CCD work', () => {
  for (const speed of [0, 1, 10]) {
    const vessel = createGlassVessel();
    advanceVesselPose(vessel, { angularVelocity: { x: 0, y: speed, z: 0 } }, .1);
    const out = stepLiquid(baseArgs({ vessel, positions: pack(.038, .06, 0),
      velocities: pack(.1, 0, 0), dt: .1, gravity: { x: 0, y: 0, z: 0 },
      densityIterations: 0, smoothingRadius: .01 }));
    assert.equal(out.ok, true, out.reason);
    for (const v of out.velocities) assert.ok(Math.abs(v) < 1e-10);
    assert.ok(out.collisionWork <= 3, `speed ${speed}: ${out.collisionWork}`);
  }
});

test('adaptive failure rolls back the whole frame and charges unsuccessful work', () => {
  const positions = pack(0, .06, 0), velocities = pack(40, 0, 0);
  const args = baseArgs({ positions, velocities, dt: .1,
    gravity: { x: 0, y: 0, z: 0 }, maxCollisionWork: 1, densityIterations: 0 });
  const out = advanceLiquid(args);
  assert.equal(out.ok, false);
  assert.deepEqual(out.positions, positions); assert.deepEqual(out.velocities, velocities);
  assert.equal(out.collisionWork, 1);
  assert.equal(out.attempts, 1);
  assert.throws(() => advanceLiquid({ ...args, maxCollisionWork: NaN }), /budget/);
});

test('neighbor-budget exhaustion fails atomically with diagnosticsComplete honor path', () => {
  const positions = pack(0, 0.05, 0, 0.01, 0.05, 0, -0.01, 0.055, 0);
  const velocities = pack(0, 0, 0, 0, 0, 0, 0, 0, 0);
  const out = stepLiquid(baseArgs({
    positions,
    velocities,
    densityIterations: 4,
    maxNeighborVisits: 8, // far below a complete density/diagnostic pass
  }));
  assert.equal(out.ok, false);
  assert.equal(out.reason, 'neighbor budget exhausted');
  assert.equal(out.retrySubstep, true);
  assert.equal(out.budgetExhausted, true);
  assert.deepEqual(out.positions, positions);
  assert.deepEqual(out.velocities, velocities);
});

test('1e12 world origin covariance keeps local settling and glass contact', () => {
  const origin = { x: 1e12, y: -2e12, z: 3e12 };
  const v = createGlassVessel({ position: origin });
  const vessel = freezeVessel(v);
  let positions = pack(0, 0.06, 0);
  let velocities = pack(0, 0, 0);
  for (let step = 0; step < 60; step++) {
    const out = stepLiquid(baseArgs({
      positions,
      velocities,
      vessel,
      origin,
      densityIterations: 1,
    }));
    assert.equal(out.ok, true, out.reason);
    positions = out.positions;
    velocities = out.velocities;
  }
  assert.ok(positions[1] > 0.004);
  assert.ok(positions[1] < 0.025);
  assert.ok(localClearance(vessel, origin, {
    x: positions[0], y: positions[1], z: positions[2],
  }) >= -1e-7);
  // Local meters stay near the vessel cavity, not reconstructed as 1e12 globals.
  assert.ok(Math.abs(positions[0]) < 0.05);
  assert.ok(Math.abs(positions[2]) < 0.05);
});

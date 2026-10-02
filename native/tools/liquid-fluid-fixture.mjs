import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createGlassVessel, advanceVesselPose } from '../../engine/water/vessel.mjs';
import { packLiquidMotionParameters } from '../../engine/water/motion-packet.mjs';
import { stepLiquid } from '../../engine/water/liquid-step.mjs';

const xyz = p => [p.x, p.y, p.z];
const quat = q => [q.x, q.y, q.z, q.w];
const vector = a => ({ x: a[0], y: a[1], z: a[2] });
const zero = { x: 0, y: 0, z: 0 };

function packedVessel(vessel) {
  const frame = pose => ({
    position: vector(xyz(pose.position).map(Math.fround)),
    orientation: Object.fromEntries(['x', 'y', 'z', 'w'].map((k, i) => [k, Math.fround(quat(pose.orientation)[i])])),
  });
  return {
    ...vessel,
    innerRadius: Math.fround(vessel.innerRadius),
    outerRadius: Math.fround(vessel.outerRadius),
    height: Math.fround(vessel.height),
    bottomThickness: Math.fround(vessel.bottomThickness),
    previousPose: frame(vessel.previousPose),
    pose: frame(vessel.pose),
  };
}

function vesselFromPacked(parameters, vessel) {
  return {
    kind: vessel.kind ?? 'hollow-cylinder',
    innerRadius: parameters[4],
    outerRadius: parameters[5],
    height: parameters[6],
    bottomThickness: parameters[7],
    previousPose: {
      position: { x: parameters[12], y: parameters[13], z: parameters[14] },
      orientation: { x: parameters[16], y: parameters[17], z: parameters[18], w: parameters[19] },
    },
    pose: {
      position: { x: parameters[20], y: parameters[21], z: parameters[22] },
      orientation: { x: parameters[24], y: parameters[25], z: parameters[26], w: parameters[27] },
    },
    linearVelocity: { ...vessel.linearVelocity },
    angularVelocity: { ...vessel.angularVelocity },
  };
}

function packedXyz(vec4) {
  const out = [];
  for (let i = 0; i < vec4.length; i += 4) out.push(vec4[i], vec4[i + 1], vec4[i + 2]);
  return out;
}

function assertFinite(values, label) {
  for (const value of values) {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new RangeError(`${label} is not finite`);
    }
  }
}

export function makeFluidFixtures() {
  function make(name, particles, {
    dt = 1 / 60,
    gravity = { x: 0, y: -9.81, z: 0 },
    linear = zero,
    angular = zero,
    radius = 0.001,
    tolerance = 1e-6,
    maxWork = 8192,
    expectFailure = false,
    authoredVessel,
    h = 0.02,
    mass = 0.001,
    restDensity = 1000,
    epsilon = 1e-6,
    bucketCount = 127,
    maxVisits = 10000,
    iterations = 4,
  } = {}) {
    const vessel = structuredClone(authoredVessel ?? createGlassVessel());
    const moved = Math.hypot(linear.x, linear.y, linear.z, angular.x, angular.y, angular.z);
    if (moved > 0) advanceVesselPose(vessel, { linearVelocity: linear, angularVelocity: angular }, dt);
    const parameters = Array.from(packLiquidMotionParameters({
      vessel,
      dt,
      gravity,
      radius,
      tolerance,
      authoredAngularPath: Math.hypot(angular.x, angular.y, angular.z) * dt,
    }));
    const positions = particles.flatMap(p => [...p[0].map(Math.fround), 1]);
    const velocities = particles.flatMap(p => [...p[1].map(Math.fround), 0]);
    const density = {
      h: Math.fround(h),
      mass: Math.fround(mass),
      restDensity: Math.fround(restDensity),
      epsilon: Math.fround(epsilon),
      bucketCount,
      maxVisits,
      iterations,
    };
    const v = packedVessel(vessel);
    const limits = [particles.length, maxWork, 0, 0];
    let expected;
    if (expectFailure || dt === 0) {
      expected = [...positions, ...velocities];
    } else {
      const stepped = stepLiquid({
        positions: packedXyz(positions),
        velocities: packedXyz(velocities),
        origin: zero,
        particleMass: density.mass,
        restDensity: density.restDensity,
        smoothingRadius: density.h,
        radius: parameters[8],
        gravity: { x: parameters[0], y: parameters[1], z: parameters[2] },
        dt: parameters[3],
        vessel: vesselFromPacked(parameters, v),
        epsilon: density.epsilon,
        densityIterations: density.iterations,
        maxNeighborVisits: Math.max(density.maxVisits, 1) * particles.length * density.iterations * 8,
        collisionTolerance: parameters[9],
      });
      if (!stepped.ok) {
        throw new Error(`${name}: CPU fluid oracle unresolved: ${stepped.reason}`);
      }
      expected = [];
      for (let i = 0; i < particles.length; i++) {
        expected.push(stepped.positions[i * 3], stepped.positions[i * 3 + 1], stepped.positions[i * 3 + 2], positions[i * 4 + 3]);
      }
      for (let i = 0; i < particles.length; i++) {
        expected.push(stepped.velocities[i * 3], stepped.velocities[i * 3 + 1], stepped.velocities[i * 3 + 2], velocities[i * 4 + 3]);
      }
    }
    const fixture = { name, parameters, limits, positions, velocities, density, expected, vesselFrame: v, expectFailure };
    assertFinite([
      ...parameters, ...positions, ...velocities, ...expected,
      density.h, density.mass, density.restDensity, density.epsilon,
    ], name);
    return fixture;
  }

  const pair = [
    [[-0.004, 0.008, 0], [0, 0, 0]],
    [[0.004, 0.008, 0], [0, 0, 0]],
  ];
  const eight = [];
  for (const y of [0.007, 0.015]) {
    for (const z of [-0.006, 0.006]) {
      for (const x of [-0.006, 0.006]) eight.push([[x, y, z], [0, 0, 0]]);
    }
  }
  const movingPair = [
    [[0.01, 0.05, 0], [0, 0, 0]],
    [[-0.01, 0.055, 0], [0, 0, 0]],
  ];
  const fixtures = [
    make('free-gravity-low-mass', [[[0, 0.06, 0], [0, 0, 0]]], { mass: 0.001 }),
    make('compressed-2-near-floor', pair, { mass: .004 }),
    make('compressed-8-near-floor', eight, { mass: .003 }),
    make('paused-compressed-fill', eight, { dt: 0, mass: .003 }),
    make('moving-glass-2', movingPair, { linear: { x: 0.3, y: 0, z: 0 }, angular: { x: 0, y: 0, z: 1 } }),
    make('moving-glass-8', eight, { mass: .003, linear: { x: 0.2, y: 0.05, z: 0 }, angular: { x: 0, y: 0, z: 0.8 } }),
    make('open-mouth-spill', [[[0, 0.11, 0], [0, 8, 0]]]),
    make('initial-glass-overlap-rollback', [[[0.041, 0.06, 0], [0, 0, 0]]], { expectFailure: true }),
    make('full-population-overlap-rollback', [
      [[0, 0.06, 0], [0.1, 0, 0]],
      [[0.041, 0.06, 0], [0, 0, 0]],
    ], { expectFailure: true }),
    make('sweep-work-budget-rollback', [[[0.1, 0.06, 0], [-20, 0, 0]]], { maxWork: 1, expectFailure: true }),
    make('singular-coincident-density-rollback', [
      [[0, 0.05, 0], [0, 0, 0]],
      [[0, 0.05, 0], [0, 0, 0]],
    ], { epsilon: 0, mass: 0.1, expectFailure: true }),
    make('density-visit-budget-rollback', eight, { bucketCount: 1, maxVisits: 1, expectFailure: true }),
    make('late-density-contact-budget-rollback', eight, { mass: .003, maxWork: 1, expectFailure: true }),
    make('late-iteration-density-budget-rollback', eight, { mass: .003, expectFailure: true }),
    make('mixed-singular-density-population-rollback', [
      [[-.01, .05, 0], [.1, 0, 0]],
      [[.01, .05, 0], [0, 0, 0]],
      [[.01, .05, 0], [0, 0, 0]],
    ], { epsilon: 0, mass: .1, expectFailure: true }),
  ];
  fixtures.find(f => f.name === 'late-iteration-density-budget-rollback').failDensityIteration = 2;
  return fixtures;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (!process.argv[2]) throw new Error('output JSON path required');
  const fixtures = makeFluidFixtures();
  const json = JSON.stringify(fixtures);
  if (json.includes('NaN') || /":null/.test(json)) throw new Error('NaN/null leaked into fixture JSON');
  fs.writeFileSync(process.argv[2], json);
  console.log(`wrote ${fixtures.length} fluid fixtures; valid=${fixtures.filter(f => !f.expectFailure).length}`);
}

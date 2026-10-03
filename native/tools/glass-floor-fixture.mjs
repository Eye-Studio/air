import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createGlassVessel } from '../../engine/water/vessel.mjs';
import { packLiquidMotionParameters } from '../../engine/water/motion-packet.mjs';
import { makeRootFixtures } from './liquid-root-fixture.mjs';

const xyz = p => [p.x, p.y, p.z];
const quat = q => [q.x, q.y, q.z, q.w];
const vector = a => ({ x: a[0], y: a[1], z: a[2] });
const zero = { x: 0, y: 0, z: 0 };
const F32_EPS = 1.1920928955078125e-7;

function packedVessel(vessel) {
  const frame = pose => ({
    position: vector(xyz(pose.position).map(Math.fround)),
    orientation: Object.fromEntries(
      ['x', 'y', 'z', 'w'].map((k, i) => [k, Math.fround(quat(pose.orientation)[i])])),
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

function farGlassVessel() {
  // Keep glass far above the world floor so floor-only cases have an independent oracle.
  const vessel = createGlassVessel();
  vessel.previousPose = {
    position: { x: 0, y: 100, z: 0 },
    orientation: { ...vessel.previousPose.orientation },
  };
  vessel.pose = {
    position: { x: 0, y: 100, z: 0 },
    orientation: { ...vessel.pose.orientation },
  };
  return vessel;
}

/** Independent finite-radius sphere vs horizontal static plane CCD (no glass). */
export function resolveFloorOnlyAnalytical({
  start, velocity, dt, radius, tolerance, floorHeight, maxContacts = 32,
}) {
  const support = floorHeight + radius;
  let p = { ...start };
  let v = { ...velocity };
  let remaining = dt;
  let contacts = 0;
  const fail = reason => ({ ok: false, reason, position: { ...start }, velocity: { ...velocity } });

  const clearanceOf = q => q.y - support;
  const applyFloor = () => {
    if (contacts >= maxContacts) return false;
    if (v.y < 0) v.y = 0;
    p = { x: p.x, y: Math.max(p.y, support), z: p.z };
    contacts += 1;
    return Number.isFinite(p.y) && clearanceOf(p) >= -tolerance;
  };

  while (remaining > 0) {
    if (contacts >= maxContacts) return fail('contact-event-budget');
    let clear = clearanceOf(p);
    if (!Number.isFinite(clear)) return fail('non-finite');
    if (clear < -tolerance) return fail('overlap');
    if (clear <= tolerance) {
      if (!applyFloor()) return fail('floor-apply');
      clear = clearanceOf(p);
    }
    let window = remaining;
    let floorEvent = false;
    if (clear > tolerance && v.y < 0) {
      const toi = clear / (-v.y);
      if (!Number.isFinite(toi) || toi < 0) return fail('toi');
      if (toi < window) {
        window = toi;
        floorEvent = true;
      } else if (toi === window) {
        floorEvent = true;
      }
    }
    p = { x: p.x + v.x * window, y: p.y + v.y * window, z: p.z + v.z * window };
    remaining -= window;
    if (floorEvent) {
      if (!applyFloor()) return fail('floor-apply');
    }
    if (remaining === 0) break;
    // The next iteration integrates the full remaining tangential motion.
  }

  let clear = clearanceOf(p);
  if (!Number.isFinite(clear) || clear < -tolerance) return fail('final-overlap');
  const floorActive = Math.abs(clear) <= tolerance * 8;
  let finalV = { ...v };
  for (let i = 0; i < 32; i++) {
    if (floorActive && finalV.y < 0) finalV.y = 0;
  }
  const velTol = F32_EPS * 8 * Math.max(1, Math.hypot(finalV.x, finalV.y, finalV.z));
  if (floorActive && finalV.y < -velTol) return fail('inward-velocity');
  return { ok: true, position: p, velocity: finalV, work: 0 };
}

function applyFloorAbi(parameters, { height = 0, enabled = 0 } = {}) {
  const out = parameters.slice();
  out[11] = Math.fround(height);
  out[15] = Math.fround(enabled);
  out[23] = Math.fround(enabled);
  return out;
}

function makeCase(name, particles, {
  dt = 0.01,
  gravity = zero,
  radius = 0.001,
  tolerance = 1e-6,
  maxWork = 8192,
  expectFailure = false,
  floorHeight = 0,
  floorEnabled = 1,
  invalidFlags = null,
  vessel = farGlassVessel(),
} = {}) {
  const authored = structuredClone(vessel);
  const v = packedVessel(authored);
  const rawParameters = [
    ...xyz(gravity), dt,
    v.innerRadius, v.outerRadius, v.height, v.bottomThickness,
    radius, tolerance, 0, 0,
    ...xyz(v.previousPose.position), 0, ...quat(v.previousPose.orientation),
    ...xyz(v.pose.position), 0, ...quat(v.pose.orientation),
  ].map(Math.fround);
  let parameters = expectFailure && invalidFlags
    ? rawParameters
    : Array.from(packLiquidMotionParameters({
      vessel: authored, dt, gravity, radius, tolerance, authoredAngularPath: 0,
    }));
  parameters = applyFloorAbi(parameters, {
    height: floorHeight,
    enabled: floorEnabled,
  });
  if (invalidFlags) {
    parameters[15] = Math.fround(invalidFlags[0]);
    parameters[23] = Math.fround(invalidFlags[1]);
  }

  const positions = particles.flatMap(p => [...p[0].map(Math.fround), 1]);
  const velocities = particles.flatMap(p => [...p[1].map(Math.fround), 0]);
  const outputs = [];
  const outputVelocities = [];

  for (let i = 0; i < particles.length; i++) {
    const start = vector(positions.slice(i * 4, i * 4 + 3));
    const initial = vector(velocities.slice(i * 4, i * 4 + 3));
    const predicted = {
      x: initial.x + parameters[0] * parameters[3],
      y: initial.y + parameters[1] * parameters[3],
      z: initial.z + parameters[2] * parameters[3],
    };
    if (expectFailure || dt === 0) {
      outputs.push(...xyz(start), 1);
      outputVelocities.push(...xyz(initial), 0);
      continue;
    }
    if (floorEnabled === 0) {
      // Disabled floor: free motion with glass far away.
      outputs.push(
        Math.fround(start.x + predicted.x * dt),
        Math.fround(start.y + predicted.y * dt),
        Math.fround(start.z + predicted.z * dt),
        1,
      );
      outputVelocities.push(...xyz(predicted).map(Math.fround), 0);
      continue;
    }
    const result = resolveFloorOnlyAnalytical({
      start, velocity: predicted, dt: parameters[3],
      radius: parameters[8], tolerance: parameters[9], floorHeight: parameters[11],
    });
    if (!result.ok) throw new Error(`${name}: floor oracle unresolved: ${result.reason}`);
    outputs.push(...xyz(result.position).map(Math.fround), 1);
    outputVelocities.push(...xyz(result.velocity).map(Math.fround), 0);
  }

  return {
    name,
    parameters,
    limits: [particles.length, maxWork, 0, 0],
    positions,
    velocities,
    expected: [...outputs, ...outputVelocities],
    expectFailure,
    vesselFrame: v,
    floorHeight: Math.fround(floorHeight),
    floorEnabled: Math.fround(floorEnabled),
  };
}

export function makeGlassFloorFixtures() {
  const r = 0.001;
  const tol = 1e-6;
  const H = 0;
  const support = H + r;
  return [
    makeCase('floor-fast-downward-ccd', [[[0, 0.05, 0], [0, -10, 0]]], {
      gravity: zero, floorHeight: H, floorEnabled: 1, radius: r, tolerance: tol,
    }),
    makeCase('floor-oblique-downward-ccd', [[[0, 0.05, 0], [2, -10, -.5]]], {
      gravity: zero, floorHeight: H, floorEnabled: 1, radius: r, tolerance: tol,
    }),
    makeCase('floor-sliding-tangent', [[[0.02, support, 0], [0.5, 0, 0]]], {
      gravity: zero, floorHeight: H, floorEnabled: 1, radius: r, tolerance: tol,
    }),
    makeCase('floor-exact-support-gravity', [[[0, support, 0], [0, 0, 0]]], {
      gravity: { x: 0, y: -9.81, z: 0 }, floorHeight: H, floorEnabled: 1, radius: r, tolerance: tol,
    }),
    makeCase('floor-initial-penetration-rollback', [[[0, support - 10 * tol, 0], [0, 0, 0]]], {
      gravity: zero, floorHeight: H, floorEnabled: 1, radius: r, tolerance: tol, expectFailure: true,
    }),
    makeCase('floor-invalid-flag-rollback', [[[0, 0.05, 0], [0, -1, 0]]], {
      gravity: zero, floorHeight: H, floorEnabled: 1, radius: r, tolerance: tol,
      expectFailure: true, invalidFlags: [1, 0],
    }),
    makeCase('floor-disabled-free-fall', [[[0, 0.02, 0], [0, -5, 0]]], {
      gravity: { x: 0, y: -9.81, z: 0 }, floorHeight: H, floorEnabled: 0, radius: r, tolerance: tol,
    }),
    makeCase('floor-disabled-paused', [[[0, 0.05, 0], [0.1, 0.2, 0.3]]], {
      dt: 0, floorHeight: H, floorEnabled: 0, radius: r, tolerance: tol,
    }),
  ];
}

/** Coupled static-wall/plane witnesses with independent closed-form endpoints. */
export function makeGlassFloorCoupledFixtures() {
  const upright = createGlassVessel();
  const inverted = createGlassVessel();
  for (const key of ['previousPose', 'pose']) {
    inverted[key] = { position: { x: 0, y: .011219999753, z: 0 },
      orientation: { x: 1, y: 0, z: 0, w: 0 } };
  }
  const overlap = makeCase('coupled-initial-floor-overlap-rollback',
    [[[0, .007600000128, 0], [0, 0, 0]]], {
      vessel: upright, radius: .0036, tolerance: 1e-5,
      floorHeight: .004020000342, expectFailure: true,
    });
  const narrow = makeCase('coupled-narrow-stationary-support',
    [[[0, .0036, 0], [0, 0, 0]]], {
      vessel: inverted, radius: .0036, tolerance: 1e-5,
    });
  const order = (name, velocity, startY = .07) => {
    const f = makeCase(name, [[[0, startY, 0], velocity]], {
      vessel: upright, floorHeight: .02,
    });
    // Monotone x reaches the inner radial wall; monotone y reaches the plane.
    // These orthogonal stationary contacts independently remove vx and vy.
    f.expected = [f.parameters[4] - f.parameters[8], f.parameters[11] + f.parameters[8], 0, 1, 0, 0, 0, 0];
    return f;
  };
  const disabledHeight = makeCase('floor-disabled-nonzero-height-rollback',
    [[[0, .05, 0], [0, 0, 0]]], { floorHeight: 1, floorEnabled: 0, expectFailure: true });
  return [overlap, narrow, order('coupled-glass-first-then-floor', [10, -10, 0]),
    order('coupled-floor-first-then-glass', [5, -20, 0]),
    order('coupled-simultaneous-wall-floor', [10, -10, 0], .06), disabledHeight];
}

/** Empty populations still validate floor metadata and roll back root vessel/time. */
export function makeGlassFloorEmptyRootFixtures() {
  const base = makeRootFixtures().find(c => c.name === 'root-empty-move-then-pause');
  const enabled = structuredClone(base);
  enabled.name = 'floor-empty-root-enabled';
  for (const step of enabled.substeps) {
    step.parameters[11] = Math.fround(-.01);
    step.parameters[15] = step.parameters[23] = 1;
  }
  const invalid = structuredClone(enabled);
  invalid.name = 'floor-empty-root-invalid-first';
  invalid.substeps[0].parameters[23] = 0;
  invalid.expectFailure = true;
  invalid.expectedFlags = [1, 1];
  invalid.expectedVessel = [...base.vesselState];
  invalid.expectedVesselHistory = base.substeps.map(() => [...base.vesselState]);
  const late = structuredClone(enabled);
  late.name = 'floor-empty-root-invalid-paused-last';
  late.substeps[1].parameters[23] = 0;
  late.expectFailure = true;
  late.expectedFlags = [0, 1];
  late.expectedVessel = [...base.vesselState];
  late.expectedVesselHistory[1] = [...base.expectedVesselHistory[0]];
  return [enabled, invalid, late];
}

/** Numerical contracts for floor fixtures (not regex-only). */
export function probeGlassFloorContracts(fixtures = makeGlassFloorFixtures()) {
  const byName = Object.fromEntries(fixtures.map(f => [f.name, f]));
  const required = [
    'floor-fast-downward-ccd',
    'floor-sliding-tangent',
    'floor-exact-support-gravity',
    'floor-initial-penetration-rollback',
    'floor-invalid-flag-rollback',
    'floor-disabled-free-fall',
    'floor-disabled-paused',
  ];
  for (const name of required) {
    if (!byName[name]) throw new Error(`missing fixture ${name}`);
  }

  for (const f of fixtures) {
    if (f.parameters.length !== 28) throw new Error(`${f.name}: ABI length`);
    if (f.limits.length !== 4) throw new Error(`${f.name}: limits`);
    if (f.expected.length !== f.positions.length * 2) throw new Error(`${f.name}: expected size`);
    if (f.name.includes('invalid-flag')) {
      if (f.parameters[15] === f.parameters[23]) throw new Error(`${f.name}: expected mismatched flags`);
    } else if (f.parameters[15] !== f.parameters[23]) {
      throw new Error(`${f.name}: flag mismatch in payload`);
    } else if (!(f.parameters[15] === 0 || f.parameters[15] === 1)) {
      throw new Error(`${f.name}: flag not exact 0/1`);
    }
  }

  const fast = byName['floor-fast-downward-ccd'];
  const r = fast.parameters[8];
  const H = fast.parameters[11];
  const tol = fast.parameters[9];
  const support = H + r;
  // Hit floor mid-step, residual vy must be non-inward, y near support+skin.
  if (!(fast.expected[1] >= support - tol)) throw new Error('fast CCD under floor');
  if (!(fast.expected[1] <= support + tol * 8)) throw new Error('fast CCD too high');
  if (!(fast.expected[5] >= -F32_EPS * 8)) throw new Error('fast CCD inward velocity');
  if (!(fast.positions[1] > support + 0.01)) throw new Error('fast CCD start not elevated');

  const slide = byName['floor-sliding-tangent'];
  if (!(Math.abs(slide.expected[4] - 0.5) < 1e-6)) throw new Error('slide lost tangent speed');
  if (!(slide.expected[5] >= -F32_EPS * 8)) throw new Error('slide inward');
  if (!(slide.expected[1] >= support - tol)) throw new Error('slide sank');

  const supportCase = byName['floor-exact-support-gravity'];
  if (!(supportCase.expected[1] >= support - tol)) throw new Error('support sank');
  if (!(supportCase.expected[5] >= -F32_EPS * 8)) throw new Error('support inward');

  const pen = byName['floor-initial-penetration-rollback'];
  if (!pen.expectFailure) throw new Error('penetration must fail');
  if (pen.expected.join() !== [...pen.positions, ...pen.velocities].join()) {
    throw new Error('penetration rollback mismatch');
  }

  const bad = byName['floor-invalid-flag-rollback'];
  if (!bad.expectFailure) throw new Error('invalid flags must fail');
  if (!(bad.parameters[15] === 1 && bad.parameters[23] === 0)) {
    throw new Error('invalid flag witness malformed');
  }

  const disabled = byName['floor-disabled-free-fall'];
  if (disabled.parameters[15] !== 0 || disabled.parameters[23] !== 0) {
    throw new Error('disabled flags');
  }
  const dt = disabled.parameters[3];
  const g = disabled.parameters[1];
  const vy0 = disabled.velocities[1];
  const predVy = vy0 + g * dt;
  const expectY = disabled.positions[1] + predVy * dt;
  if (!(Math.abs(disabled.expected[1] - expectY) < 1e-6)) {
    throw new Error('disabled must free-fall through floor');
  }
  if (!(disabled.expected[1] < support)) throw new Error('disabled did not cross floor');

  return {
    cases: fixtures.length,
    floorEnabled: fixtures.filter(f => f.floorEnabled === 1 && !f.expectFailure).length,
    failures: fixtures.filter(f => f.expectFailure).length,
    supportY: support,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (!process.argv[2]) throw new Error('output JSON path required');
  if (process.argv.includes('--root')) {
    fs.writeFileSync(process.argv[2], JSON.stringify(makeGlassFloorEmptyRootFixtures()));
  } else {
    const fixtures = makeGlassFloorFixtures();
    probeGlassFloorContracts(fixtures);
    fs.writeFileSync(process.argv[2], JSON.stringify([...fixtures, ...makeGlassFloorCoupledFixtures()]));
  }
}

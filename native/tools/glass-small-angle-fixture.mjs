import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { queryVesselBoundary } from '../../engine/water/vessel.mjs';
import { resolveVesselContact } from '../../engine/water/contact-response.mjs';
import { createVesselMotion, interpolateVesselQuaternion, normalizeVesselQuaternion }
  from '../../engine/water/vessel-motion.mjs';

const xyz = p => [p.x, p.y, p.z];
const vector = a => ({ x: a[0], y: a[1], z: a[2] });

/** Actual pour frame208 particle25 motion packet (f32 words). */
export const PARTICLE25_PARAMETERS = Object.freeze([
  0, -9.8100004196167, 0, 0.008333333767950535,
  0.03999999910593033, 0.0430000014603138, 0.11999999731779099, 0.004000000189989805,
  0.003599999938160181, 0.000009999999747378752, 0.010000000707805157, 0,
  0, 0.18499986827373505, 0, 0,
  0, 0, 0.6742879152297974, 0.738468587398529,
  0, 0.18624986708164215, 0, 0,
  0, 0, 0.6779717803001404, 0.7350879311561584,
]);
export const PARTICLE25_POSITION = Object.freeze([
  -0.0072782086208462715, 0.18950732052326202, -0.0012260318035259843, 1,
]);
export const PARTICLE25_VELOCITY = Object.freeze([
  -0.006548780482262373, 0.1382303088903427, -0.00898690801113844, 0,
]);

const SLERP_SMALL = 1e-4;
const QUAT_EPS = 1e-12;

/** CPU mirror of the old GPU sin-weight path (returns null when sin guard trips). */
export function oldInterpQuat(a, b, angle, t) {
  let wa = 1 - t, wb = t;
  if (angle > 0) {
    const theta = angle * 0.5;
    const sinTheta = Math.sin(theta);
    if (!(Math.abs(sinTheta) > QUAT_EPS)) return null;
    wa = Math.sin((1 - t) * theta) / sinTheta;
    wb = Math.sin(t * theta) / sinTheta;
  }
  const q = a.map((v, i) => v * wa + b[i] * wb);
  const n = Math.hypot(...q);
  if (!(n > QUAT_EPS) || !Number.isFinite(n)) return null;
  return q.map(v => v / n);
}

function sincPoly(x) {
  const x2 = x * x;
  return 1 - x2 * (1 / 6 - x2 * (1 / 120 - x2 / 5040));
}

/** CPU mirror of the candidate stable GPU interp (unit endpoint quaternion). */
export function stableInterpQuat(a, b, angle, t) {
  let wa = 1 - t, wb = t;
  if (angle > 0) {
    const theta = angle * 0.5;
    if (Math.abs(theta) < SLERP_SMALL) {
      const sincTheta = sincPoly(theta);
      if (!(Math.abs(sincTheta) > QUAT_EPS)) return null;
      wa = (1 - t) * sincPoly((1 - t) * theta) / sincTheta;
      wb = t * sincPoly(t * theta) / sincTheta;
    } else {
      const sinTheta = Math.sin(theta);
      if (!(Math.abs(sinTheta) > QUAT_EPS)) return null;
      wa = Math.sin((1 - t) * theta) / sinTheta;
      wb = Math.sin(t * theta) / sinTheta;
    }
  }
  const q = a.map((v, i) => v * wa + b[i] * wb);
  const n = Math.hypot(...q);
  if (!(n > QUAT_EPS) || !Number.isFinite(n)) return null;
  return q.map(v => v / n);
}

export function vesselFromMotionParameters(parameters) {
  const p = Float32Array.from(parameters, Math.fround);
  if (p.length !== 28) throw new RangeError('motion parameters require 28 f32 words');
  const dt = p[3];
  const previousPose = {
    position: { x: p[12], y: p[13], z: p[14] },
    orientation: { x: p[16], y: p[17], z: p[18], w: p[19] },
  };
  const pose = {
    position: { x: p[20], y: p[21], z: p[22] },
    orientation: { x: p[24], y: p[25], z: p[26], w: p[27] },
  };
  const linearVelocity = dt > 0
    ? {
      x: (pose.position.x - previousPose.position.x) / dt,
      y: (pose.position.y - previousPose.position.y) / dt,
      z: (pose.position.z - previousPose.position.z) / dt,
    }
    : { x: 0, y: 0, z: 0 };
  // Authored path is the scalar bound; axis follows shortest chord (here Z pour).
  const q0 = normalizeVesselQuaternion(previousPose.orientation);
  let q1 = normalizeVesselQuaternion(pose.orientation);
  if (q0.reduce((s, v, i) => s + v * q1[i], 0) < 0) q1 = q1.map(v => -v);
  const difference = q1.map((v, i) => v - q0[i]);
  const angle = 4 * Math.asin(Math.min(1, Math.hypot(...difference) * 0.5));
  const [dx, dy, dz, dw] = difference;
  const axis = [
    dx * q0[3] - dw * q0[0] - dy * q0[2] + dz * q0[1],
    dy * q0[3] - dw * q0[1] - dz * q0[0] + dx * q0[2],
    dz * q0[3] - dw * q0[2] - dx * q0[1] + dy * q0[0],
  ];
  const axisNorm = Math.hypot(...axis);
  const angularVelocity = (dt > 0 && axisNorm > 0 && angle > 0)
    ? {
      x: axis[0] / axisNorm * (angle / dt),
      y: axis[1] / axisNorm * (angle / dt),
      z: axis[2] / axisNorm * (angle / dt),
    }
    : { x: 0, y: 0, z: 0 };
  return {
    innerRadius: p[4], outerRadius: p[5], height: p[6], bottomThickness: p[7],
    previousPose, pose, linearVelocity, angularVelocity,
  };
}

function chordAngle(a, b) {
  const d = b.map((v, i) => v - a[i]);
  return 4 * Math.asin(Math.min(1, Math.hypot(...d) * 0.5));
}

function resolveExpected(parameters, positions, velocities, maxWork) {
  const vessel = vesselFromMotionParameters(parameters);
  const count = positions.length / 4;
  const outputs = [], outputVelocities = [];
  for (let i = 0; i < count; i++) {
    const start = vector(positions.slice(i * 4, i * 4 + 3));
    const initial = vector(velocities.slice(i * 4, i * 4 + 3));
    const predicted = {
      x: initial.x + parameters[0] * parameters[3],
      y: initial.y + parameters[1] * parameters[3],
      z: initial.z + parameters[2] * parameters[3],
    };
    const result = resolveVesselContact(vessel, {
      start, velocity: predicted, dt: parameters[3],
      radius: parameters[8], tolerance: parameters[9], maxWork,
    });
    if (!result.ok) throw new Error(`CPU oracle unresolved: ${result.reason ?? 'unknown'}`);
    const motion = createVesselMotion(vessel, parameters[3]);
    const contacts = ['wall', 'bottom'].map(feature => queryVesselBoundary(vessel, result.position, feature))
      .filter(b => Math.abs(b.distance - parameters[8]) <= parameters[9] * 8)
      .map(b => ({ ...b, velocity: motion.boundaryVelocity(b.surfacePoint, 1) }));
    const finalVelocity = { ...result.velocity };
    for (let projection = 0; projection < 32; projection++) {
      for (const b of contacts) {
        const inward = xyz(finalVelocity).reduce(
          (sum, val, k) => sum + (val - xyz(b.velocity)[k]) * xyz(b.normal)[k], 0);
        if (inward < 0) for (const key of ['x', 'y', 'z']) finalVelocity[key] -= b.normal[key] * inward;
      }
    }
    outputs.push(...xyz(result.position), positions[i * 4 + 3]);
    outputVelocities.push(...xyz(finalVelocity), velocities[i * 4 + 3]);
  }
  return { expected: [...outputs, ...outputVelocities], vesselFrame: vessel };
}

function makeCase(name, parameters, positions, velocities, {
  maxWork = 8192, expectFailure = false, notes = '', oldGpuFailure,
} = {}) {
  const packed = Float32Array.from(parameters, Math.fround);
  const pos = Float32Array.from(positions, Math.fround);
  const vel = Float32Array.from(velocities, Math.fround);
  if (expectFailure) {
    return {
      name, parameters: Array.from(packed), limits: [pos.length / 4, maxWork, 0, 0],
      positions: Array.from(pos), velocities: Array.from(vel),
      expected: [...pos, ...vel], expectFailure: true, vesselFrame: vesselFromMotionParameters(packed),
      notes, ...(oldGpuFailure ? { oldGpuFailure } : {}),
    };
  }
  const { expected, vesselFrame } = resolveExpected(packed, pos, vel, maxWork);
  return {
    name, parameters: Array.from(packed), limits: [pos.length / 4, maxWork, 0, 0],
    positions: Array.from(pos), velocities: Array.from(vel),
    expected, expectFailure: false, vesselFrame, notes,
    ...(oldGpuFailure ? { oldGpuFailure } : {}),
  };
}

function zRotationEndpoints(angle) {
  const half = angle * 0.5;
  const q0 = normalizeVesselQuaternion({ x: 0, y: 0, z: 0, w: 1 });
  const q1 = normalizeVesselQuaternion({ x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) });
  return { q0, q1, angle: chordAngle(q0, q1) };
}

function baseDimsParameters({
  dt = 1 / 120, gravityY = -9.81, angularPath, q0, q1,
  // Vessel origin; particle fixtures use local y≈0.06 above the bottom slab.
  prevY = 0, curY = 0, radius = 0.0036, tolerance = 1e-5,
} = {}) {
  return [
    0, gravityY, 0, dt,
    0.04, 0.043, 0.12, 0.004,
    radius, tolerance, angularPath, 0,
    0, prevY, 0, 0,
    ...q0,
    0, curY, 0, 0,
    ...q1,
  ].map(Math.fround);
}

/** Strict motion-probe fixtures: particle25 failure plus small/large-angle variants. */
export function makeGlassSmallAngleFixtures() {
  const particle25 = makeCase(
    'particle25-pour-frame208',
    PARTICLE25_PARAMETERS,
    PARTICLE25_POSITION,
    PARTICLE25_VELOCITY,
    { notes: 'Actual pour frame208 particle25; old GPU invalid via glassInterpQuat sin guard', oldGpuFailure: 'numerical' },
  );

  // Tiny remaining-window half-angle where sin(theta) fails the 1e-12 guard.
  const tinyTheta = 5e-13;
  const tinyAngle = tinyTheta * 2;
  const tiny = zRotationEndpoints(tinyAngle);
  const tinyParams = baseDimsParameters({
    angularPath: Math.max(tiny.angle, tinyAngle) + 1e-12,
    q0: tiny.q0, q1: tiny.q1, gravityY: 0,
  });
  // On-axis particle: Z rotation leaves clearance; exercises pose interpolation.
  const tinyCase = makeCase(
    'small-angle-sin-guard',
    tinyParams,
    [0, 0.06, 0, 1],
    [0, 0, 0, 0],
    { notes: 'Authored half-angle below QUAT_EPS sin guard; stable sinc must succeed' },
  );

  // Explicit remaining-window scale of the particle25 chord (~1e-10 span).
  const windowSpan = 1e-10;
  const windowAngle = createVesselMotion(particle25.vesselFrame, particle25.parameters[3]).angle
    * windowSpan;
  const win = zRotationEndpoints(windowAngle);
  const windowParams = baseDimsParameters({
    angularPath: Math.max(win.angle, windowAngle) + 1e-15,
    q0: win.q0, q1: win.q1, gravityY: 0,
  });
  const windowCase = makeCase(
    'small-angle-remaining-window',
    windowParams,
    [0, 0.06, 0, 1],
    [0, 0, 0, 0],
    { notes: 'Remaining-window scale of pour chord; old sin path must flag invalid' },
  );

  // Large-angle path must keep classic sin weights (still <= pi/2 bound).
  const large = zRotationEndpoints(Math.PI / 2);
  const largeParams = baseDimsParameters({
    dt: 0.01,
    angularPath: Math.PI / 2,
    q0: large.q0, q1: large.q1,
    gravityY: 0, radius: 0.001, tolerance: 1e-6,
  });
  const largeCase = makeCase(
    'large-angle-quarter-turn',
    largeParams,
    [0, 0.06, 0, 1],
    [0, 0, 0, 0],
    { notes: 'Quarter-turn keeps large-angle sin path; endpoint unit quaternion' },
  );

  // Zero rotation: lerp path, independent of sinc.
  const zeroParams = baseDimsParameters({
    angularPath: 0, q0: [0, 0, 0, 1], q1: [0, 0, 0, 1],
    gravityY: -9.81,
  });
  const zeroCase = makeCase(
    'zero-angle-lerp',
    zeroParams,
    [0, 0.06, 0, 1],
    [0, 0, 0, 0],
    { notes: 'angle==0 uses linear weights; no sinc branch' },
  );

  return [particle25, tinyCase, windowCase, largeCase, zeroCase];
}

/** Contract probes for fixture authoring (not WGSL source regex). */
export function probeSmallAngleContracts(fixtures = makeGlassSmallAngleFixtures()) {
  const byName = Object.fromEntries(fixtures.map(f => [f.name, f]));
  const p25 = byName['particle25-pour-frame208'];
  if (!p25) throw new Error('missing particle25-pour-frame208');
  if (p25.parameters.some((v, i) => !Object.is(Math.fround(v), Math.fround(PARTICLE25_PARAMETERS[i])))) {
    throw new Error('particle25 parameters drifted from recorded pour words');
  }
  if (p25.positions.some((v, i) => !Object.is(Math.fround(v), Math.fround(PARTICLE25_POSITION[i])))
    || p25.velocities.some((v, i) => !Object.is(Math.fround(v), Math.fround(PARTICLE25_VELOCITY[i])))) {
    throw new Error('particle25 state drifted from recorded pour particle');
  }
  if (p25.expectFailure) throw new Error('particle25 CPU oracle must succeed');

  const a = [0, 0, 0, 1];
  const half = 5e-13;
  const b = normalizeVesselQuaternion({ x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) });
  const angle = chordAngle(a, b);
  const old = oldInterpQuat(a, b, angle, 0.37);
  const stable = stableInterpQuat(a, b, angle, 0.37);
  if (old !== null) throw new Error('old sin path should fail tiny half-angle guard');
  if (!stable) throw new Error('stable sinc path failed tiny half-angle');
  if (Math.abs(Math.hypot(...stable) - 1) > 1e-12) throw new Error('stable endpoint not unit');

  const largeHalf = Math.PI / 4;
  const largeB = normalizeVesselQuaternion({
    x: 0, y: 0, z: Math.sin(largeHalf), w: Math.cos(largeHalf),
  });
  const largeAngle = chordAngle(a, largeB);
  const largeOld = oldInterpQuat(a, largeB, largeAngle, 0.25);
  const largeStable = stableInterpQuat(a, largeB, largeAngle, 0.25);
  const largeRef = interpolateVesselQuaternion(a, largeB, largeAngle, 0.25);
  for (const q of [largeOld, largeStable]) {
    if (!q) throw new Error('large-angle interp failed');
    if (['x', 'y', 'z', 'w'].some((k, i) => Math.abs(q[i] - largeRef[k]) > 1e-12)) {
      throw new Error('large-angle path drifted from vessel-motion reference');
    }
  }

  for (const name of ['small-angle-sin-guard', 'small-angle-remaining-window']) {
    const f = byName[name];
    if (!f) throw new Error(`missing ${name}`);
    const qa = f.parameters.slice(16, 20);
    let qb = f.parameters.slice(24, 28);
    if (qa.reduce((s, v, i) => s + v * qb[i], 0) < 0) qb = qb.map(v => -v);
    const packedAngle = chordAngle(qa, qb);
    if (oldInterpQuat(qa, qb, packedAngle, 0.37) !== null) {
      throw new Error(`${name}: packed endpoints must trip old sin guard`);
    }
    if (!stableInterpQuat(qa, qb, packedAngle, 0.37)) {
      throw new Error(`${name}: stable sinc must accept packed endpoints`);
    }
  }

  for (const f of fixtures) {
    if (f.parameters.length !== 28 || f.limits.length !== 4) throw new Error(`${f.name}: ABI`);
    if (f.limits[0] !== f.positions.length / 4) throw new Error(`${f.name}: count`);
    if (f.expected.length !== f.positions.length * 2) throw new Error(`${f.name}: expected width`);
    const recordedFailure = f.name === 'particle25-pour-frame208' ? 'numerical' : undefined;
    if (f.oldGpuFailure !== recordedFailure) throw new Error(`${f.name}: unsupported old GPU failure claim`);
    if (![...f.parameters, ...f.expected].every(Number.isFinite)) throw new Error(`${f.name}: nonfinite`);
    if (!f.expectFailure) {
      const vessel = vesselFromMotionParameters(f.parameters);
      const start = vector(f.positions.slice(0, 3));
      const predicted = {
        x: f.velocities[0] + f.parameters[0] * f.parameters[3],
        y: f.velocities[1] + f.parameters[1] * f.parameters[3],
        z: f.velocities[2] + f.parameters[2] * f.parameters[3],
      };
      const again = resolveVesselContact(vessel, {
        start, velocity: predicted, dt: f.parameters[3],
        radius: f.parameters[8], tolerance: f.parameters[9], maxWork: f.limits[1],
      });
      if (!again.ok) throw new Error(`${f.name}: independent resolveVesselContact failed`);
      if (Math.abs(again.position.x - f.expected[0]) > 1e-12
        || Math.abs(again.position.y - f.expected[1]) > 1e-12
        || Math.abs(again.position.z - f.expected[2]) > 1e-12) {
        throw new Error(`${f.name}: expected position drifted from resolveVesselContact`);
      }
    }
  }
  return {
    cases: fixtures.length,
    particle25: p25.name,
    tinyOldFails: old === null,
    tinyStableUnit: Math.hypot(...stable),
    largeAgree: true,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (!process.argv[2]) throw new Error('output JSON path required');
  const fixtures = makeGlassSmallAngleFixtures();
  console.log(JSON.stringify(probeSmallAngleContracts(fixtures)));
  fs.writeFileSync(process.argv[2], JSON.stringify(fixtures));
}

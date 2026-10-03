import test from 'node:test';
import assert from 'node:assert/strict';
import { createGlassLiquidScene } from '../engine/game/glass-liquid-scene.mjs';
import { advanceVesselPose } from '../engine/water/vessel.mjs';
import { packLiquidMotionParameters } from '../engine/water/motion-packet.mjs';
import {
  GLASS_FLUID_PROFILES,
  selectGlassFluidProfile,
  glassFluidMotionIntent,
  buildGlassFluidSequence,
} from '../native/tools/glass-fluid-sequence.mjs';

const DT = 1 / 120;

function endpoint(cases) {
  const p = cases.at(-1).parameters;
  return {
    position: p.slice(20, 23),
    orientation: p.slice(24, 28),
    angularPath: p[10],
  };
}

function pathSum(profile, frames) {
  let sum = 0;
  for (let frame = 0; frame < frames; frame++) {
    sum += Math.abs(glassFluidMotionIntent(profile, frame).angularVelocity.z) * DT;
  }
  return sum;
}

test('profile selection is mutually exclusive via exported intents', () => {
  assert.equal(selectGlassFluidProfile({}), 'static');
  assert.equal(selectGlassFluidProfile({ tilt: true }), 'tilt');
  assert.equal(selectGlassFluidProfile({ lift: true }), 'lift');
  assert.equal(selectGlassFluidProfile({ pour: true }), 'pour');
  assert.deepEqual(GLASS_FLUID_PROFILES, ['static', 'tilt', 'lift', 'pour']);
  for (const flags of [
    { tilt: true, lift: true },
    { tilt: true, pour: true },
    { lift: true, pour: true },
    { tilt: true, lift: true, pour: true },
  ]) {
    assert.throws(() => selectGlassFluidProfile(flags), /Choose one motion profile/);
  }
});

test('legacy tilt and lift intents are unchanged', () => {
  for (let frame = 0; frame < 240; frame++) {
    const tilt = glassFluidMotionIntent('tilt', frame);
    const lift = glassFluidMotionIntent('lift', frame);
    const staticIntent = glassFluidMotionIntent('static', frame);
    assert.deepEqual(staticIntent, { linearVelocity: { x: 0, y: 0, z: 0 }, angularVelocity: { x: 0, y: 0, z: 0 } });
    assert.deepEqual(tilt.linearVelocity, { x: 0, y: 0, z: 0 });
    assert.equal(tilt.angularVelocity.z, frame >= 120 && frame < 180 ? .4 : 0);
    assert.deepEqual(lift.linearVelocity, { x: 0, y: .15, z: 0 });
    assert.deepEqual(lift.angularVelocity, { x: 0, y: 0, z: 0 });
  }
  assert.ok(Math.abs(pathSum('tilt', 240) - 0.2) < 1e-12);
  assert.equal(pathSum('lift', 240), 0);
  assert.equal(pathSum('static', 240), 0);
});

test('pour schedule settles, rotates 2.4 rad with concurrent lift, then holds', () => {
  for (let frame = 0; frame < 480; frame++) {
    const intent = glassFluidMotionIntent('pour', frame);
    if (frame < 60 || frame >= 300) {
      assert.deepEqual(intent, { linearVelocity: { x: 0, y: 0, z: 0 }, angularVelocity: { x: 0, y: 0, z: 0 } });
    } else {
      assert.deepEqual(intent, { linearVelocity: { x: 0, y: .15, z: 0 }, angularVelocity: { x: 0, y: 0, z: 1.2 } });
    }
  }
  assert.ok(Math.abs(pathSum('pour', 480) - 2.4) < 1e-12);
  assert.equal(pathSum('pour', 60), 0);
  assert.ok(Math.abs(pathSum('pour', 300) - 2.4) < 1e-12);
});

test('legacy static/tilt/lift authored endpoints and names stay bit-stable', () => {
  const staticSeq = buildGlassFluidSequence({ frames: 240, profile: 'static' });
  const tiltSeq = buildGlassFluidSequence({ frames: 240, profile: 'tilt' });
  const liftSeq = buildGlassFluidSequence({ frames: 240, profile: 'lift' });
  assert.equal(staticSeq.cases[0].name, 'static-glass-0');
  assert.equal(tiltSeq.cases[179].name, 'tilt-glass-179');
  assert.equal(liftSeq.cases[239].name, 'lift-glass-239');

  const staticEnd = endpoint(staticSeq.cases);
  assert.deepEqual(staticEnd.position, [0, 0, 0]);
  assert.deepEqual(staticEnd.orientation, [0, 0, 0, 1]);
  assert.equal(staticEnd.angularPath, 0);

  const tiltEnd = endpoint(tiltSeq.cases);
  assert.deepEqual(tiltEnd.position, [0, 0, 0]);
  // 0.2 rad about Z with f32 publication feedback.
  assert.equal(tiltEnd.orientation[0], 0);
  assert.equal(tiltEnd.orientation[1], 0);
  assert.ok(Math.abs(tiltEnd.orientation[2] - Math.sin(0.1)) < 2e-7);
  assert.ok(Math.abs(tiltEnd.orientation[3] - Math.cos(0.1)) < 2e-7);
  // Authored path bound is the exact per-step ωΔt, rounded outward in f32 packing.
  assert.ok(tiltSeq.cases[120].parameters[10] >= .4 * DT);
  assert.ok(tiltSeq.cases[120].parameters[10] <= .4 * DT * (1 + 1e-6));
  assert.equal(tiltSeq.cases[119].parameters[10], 0);
  assert.equal(tiltSeq.cases[180].parameters[10], 0);

  const liftEnd = endpoint(liftSeq.cases);
  assert.equal(liftEnd.position[0], 0);
  assert.equal(liftEnd.position[2], 0);
  assert.ok(Math.abs(liftEnd.position[1] - 0.3) < 1e-6);
  assert.deepEqual(liftEnd.orientation, [0, 0, 0, 1]);
  assert.equal(liftEnd.angularPath, 0);
});

test('pour authored endpoints, path bounds and floor clearance lift', () => {
  const { cases } = buildGlassFluidSequence({ frames: 480, profile: 'pour' });
  assert.equal(cases.length, 480);
  assert.equal(cases[0].name, 'pour-glass-0');
  assert.equal(cases[59].parameters[10], 0);
  assert.ok(cases[60].parameters[10] >= 1.2 * DT);
  assert.ok(cases[299].parameters[10] >= 1.2 * DT);
  assert.equal(cases[300].parameters[10], 0);
  assert.equal(cases[479].parameters[10], 0);

  const end = endpoint(cases);
  assert.equal(end.position[0], 0);
  assert.equal(end.position[2], 0);
  assert.ok(Math.abs(end.position[1] - 0.3) < 1e-6, `pour Δy=${end.position[1]}`);
  assert.equal(end.orientation[0], 0);
  assert.equal(end.orientation[1], 0);
  assert.ok(Math.abs(end.orientation[2] - Math.sin(1.2)) < 2e-6);
  assert.ok(Math.abs(end.orientation[3] - Math.cos(1.2)) < 2e-6);

  // Concurrent lift keeps inverted geometry above the visual floor (y=0).
  const lowestLocalY = (() => {
    const r = 0.043, h = 0.12, th = 2.4;
    return end.position[1] + (-r * Math.abs(Math.sin(th)) + h * Math.cos(th));
  })();
  assert.ok(lowestLocalY > 0.15, `expected floor clearance, got ${lowestLocalY}`);

  // Hold freezes the poured pose.
  assert.deepEqual(cases[479].parameters.slice(20, 28), cases[300].parameters.slice(20, 28));
});

test('f32 pose feedback chain seeds each next authored step', () => {
  for (const profile of ['tilt', 'lift', 'pour']) {
    const frames = profile === 'pour' ? 480 : 240;
    const { cases } = buildGlassFluidSequence({ frames, profile });
    for (let i = 0; i < cases.length - 1; i++) {
      const published = cases[i].parameters;
      assert.deepEqual(cases[i + 1].parameters.slice(16, 20), published.slice(24, 28));
      const scene = createGlassLiquidScene();
      scene.vessel.previousPose = {
        position: { x: published[20], y: published[21], z: published[22] },
        orientation: { x: published[24], y: published[25], z: published[26], w: published[27] },
      };
      scene.vessel.pose = {
        position: { x: published[20], y: published[21], z: published[22] },
        orientation: { x: published[24], y: published[25], z: published[26], w: published[27] },
      };
      const intent = glassFluidMotionIntent(profile, i + 1);
      advanceVesselPose(scene.vessel, intent, DT);
      const packed = Array.from(packLiquidMotionParameters({
        vessel: scene.vessel, dt: DT, gravity: { x: 0, y: -9.81, z: 0 },
        radius: scene.radius, tolerance: scene.tolerance,
        authoredAngularPath: Math.abs(intent.angularVelocity.z) * DT, floorY: scene.floorY,
      }));
      assert.deepEqual(
        packed.slice(20, 28),
        cases[i + 1].parameters.slice(20, 28),
        `${profile} frame ${i + 1} must continue from prior f32 publication`,
      );
    }
  }
});

test('f32 feedback diverges from a pure f64 pour path', () => {
  const { cases } = buildGlassFluidSequence({ frames: 480, profile: 'pour' });
  const scene = createGlassLiquidScene();
  for (let frame = 0; frame < 480; frame++) {
    advanceVesselPose(scene.vessel, glassFluidMotionIntent('pour', frame), scene.fixedStep);
  }
  const pure = scene.vessel.pose;
  const authored = endpoint(cases);
  // After 2.4 rad of compounded steps, f32 publication feedback is not an ideal f64 integral.
  const qDelta = Math.hypot(
    pure.orientation.z - authored.orientation[2],
    pure.orientation.w - authored.orientation[3],
  );
  assert.ok(qDelta > 0, 'expected f32 feedback chain to differ from pure f64 pose');
  assert.ok(qDelta < 1e-5, `feedback stayed near authored pour, delta=${qDelta}`);
});

test('pour/tilt angular path bounds survive motion packing', () => {
  const scene = createGlassLiquidScene();
  for (const [profile, frame, rate] of [['tilt', 120, .4], ['pour', 60, 1.2]]) {
    const intent = glassFluidMotionIntent(profile, frame);
    advanceVesselPose(scene.vessel, intent, DT);
    const path = Math.abs(intent.angularVelocity.z) * DT;
    assert.equal(path, rate * DT);
    const packed = packLiquidMotionParameters({
      vessel: scene.vessel, dt: DT, gravity: { x: 0, y: -9.81, z: 0 },
      radius: scene.radius, tolerance: scene.tolerance, authoredAngularPath: path,
    });
    assert.ok(packed[10] >= path);
  }
});

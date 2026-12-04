import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  acceptRocketPresentedIllumination,
  applyRocketCutoffTemporalPolicy,
  createRocketRigidLayer,
  rocketFlightIlluminated,
} from '../engine/game/rocket-rigid-layer.mjs';
import { rocketExhaustLights } from '../engine/effects/rocket-exhaust-lighting.mjs';

const radius = 6371000;
const identity = Float32Array.from([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const center = { x: 0, y: -radius, z: 0 };

function burningSnapshot() {
  const s = new Float64Array(20);
  s[0] = 1;
  s[2] = radius + 25;
  s[8] = 1;
  s[11] = 5_500_000;
  s[13] = 1;
  return s;
}

function flightFromSnapshot(snapshot) {
  return {
    vehicle: { snapshot },
    attitude: { forward: { x: 0, y: 1, z: 0 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 0, z: -1 } },
  };
}

test('rocketFlightIlluminated tracks the same cutoff gate as finite exhaust emitters', () => {
  const snapshot = burningSnapshot();
  const author = {
    attitude: flightFromSnapshot(snapshot).attitude,
    nozzles: [[0, -22.5, 0]],
    nominalThrustN: 5_500_000,
    bodyRadius: radius,
  };
  assert.equal(rocketFlightIlluminated(snapshot), true);
  assert.equal(rocketExhaustLights({ ...author, snapshot }).length, 1);
  snapshot[13] = 0;
  assert.equal(rocketFlightIlluminated(snapshot), false);
  assert.deepEqual(rocketExhaustLights({ ...author, snapshot }), []);
  snapshot[13] = 1;
  snapshot[11] = 0;
  assert.equal(rocketFlightIlluminated(snapshot), false);
});

test('rigid capture exposes immutable exhaustActive from the same packed lights', () => {
  const lit = burningSnapshot();
  const layer = createRocketRigidLayer({
    mesh: 1,
    bodyCenter: center,
    bodyRadius: radius,
    getFlight: () => flightFromSnapshot(lit),
    makeViewProjection: () => identity.slice(),
    nozzles: [[0, -22.5, 0]],
    nominalThrustN: 5_500_000,
  });
  const burning = layer.captureFrame();
  assert.equal(burning.exhaustActive, true);
  assert.equal(burning.lightsForOrigin({ x: 0, y: 0, z: 0 }).length, 1);
  burning.discard();
  lit[13] = 0;
  const cutoff = layer.captureFrame();
  assert.equal(cutoff.exhaustActive, false);
  assert.equal(cutoff.lightsForOrigin({ x: 0, y: 0, z: 0 }).length, 0);
  layer.dispose();
});

test('applyRocketCutoffTemporalPolicy: steady-state, cutoff, FG skip, disabled temporal, non-rocket', () => {
  const step = (overrides) => applyRocketCutoffTemporalPolicy({
    rocketMission: true,
    temporalBlend: 0.5,
    illuminatedThisFrame: true,
    lastAcceptedIlluminated: true,
    pendingCutoffHistoryReset: false,
    forceResetAccumulation: false,
    ...overrides,
  });

  const steady = step({ illuminatedThisFrame: true, lastAcceptedIlluminated: true });
  assert.equal(steady.pendingCutoffHistoryReset, false);
  assert.equal(steady.forceResetAccumulation, false);

  const cutoff = step({ illuminatedThisFrame: false, lastAcceptedIlluminated: true });
  assert.equal(cutoff.pendingCutoffHistoryReset, true);
  assert.equal(cutoff.forceResetAccumulation, true);

  let pending = cutoff.pendingCutoffHistoryReset;
  const fgSkip = step({
    illuminatedThisFrame: false,
    lastAcceptedIlluminated: true,
    pendingCutoffHistoryReset: pending,
  });
  assert.equal(fgSkip.forceResetAccumulation, true);
  assert.equal(fgSkip.pendingCutoffHistoryReset, true);

  const noTemporal = applyRocketCutoffTemporalPolicy({
    rocketMission: true,
    temporalBlend: 0,
    illuminatedThisFrame: false,
    lastAcceptedIlluminated: true,
    pendingCutoffHistoryReset: true,
    forceResetAccumulation: true,
  });
  assert.equal(noTemporal.pendingCutoffHistoryReset, false);

  const nonRocket = applyRocketCutoffTemporalPolicy({
    rocketMission: false,
    temporalBlend: 0.5,
    illuminatedThisFrame: null,
    lastAcceptedIlluminated: true,
    pendingCutoffHistoryReset: true,
    forceResetAccumulation: false,
  });
  assert.equal(nonRocket.pendingCutoffHistoryReset, true);
  assert.equal(nonRocket.forceResetAccumulation, false);
});

test('acceptRocketPresentedIllumination commits only real accepted drawables', () => {
  assert.equal(acceptRocketPresentedIllumination({
    rocketMission: true,
    skipSceneRender: true,
    illuminatedThisFrame: false,
  }), null);

  const accepted = acceptRocketPresentedIllumination({
    rocketMission: true,
    skipSceneRender: false,
    illuminatedThisFrame: false,
  });
  assert.deepEqual(accepted, { lastAcceptedIlluminated: false, pendingCutoffHistoryReset: false });

  assert.equal(acceptRocketPresentedIllumination({
    rocketMission: false,
    skipSceneRender: false,
    illuminatedThisFrame: true,
  }), null);
});

test('host wiring: one capture, exhaustActive, EngineRocketWorld policy, present before commit', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const rocketWorld = readFileSync(new URL('../env/browser/rocket-world.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(rocketWorld, /isIlluminated/);
  assert.match(rocketWorld, /applyRocketCutoffTemporalPolicy/);
  assert.match(rocketWorld, /acceptRocketPresentedIllumination/);
  assert.match(app, /rocketRenderFrame\?\.exhaustActive/);
  assert.doesNotMatch(app, /isIlluminated/);
  assert.match(app, /EngineRocketWorld\?\.applyRocketCutoffTemporalPolicy/);
  assert.match(app, /pendingCutoffHistoryReset:\s*pendingRocketCutoffHistoryReset/);
  assert.match(app, /EngineRocketWorld\?\.acceptRocketPresentedIllumination/);
  const presentIdx = app.indexOf('framePacket.render.rigidDraw?.commit()');
  const acceptIdx = app.indexOf('acceptRocketPresentedIllumination');
  const motionIdx = app.indexOf('const motionCutRequested = forceResetAccumulation');
  assert.ok(motionIdx > 0 && app.indexOf('applyRocketCutoffTemporalPolicy', motionIdx - 500) < motionIdx);
  assert.ok(acceptIdx > presentIdx && app.indexOf('!skipSceneRender', acceptIdx - 120) < acceptIdx);
  assert.ok(app.indexOf('if (skipSceneRender) rocketRenderFrame?.discard()') < presentIdx);
});

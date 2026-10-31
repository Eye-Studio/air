import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const app = (await readFile(new URL('../env/browser/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
const match = /function applyGeographicFreeCamera\(view\) \{[\s\S]*?\n\}\n\nasync function boot/.exec(app);
assert.ok(match, 'shared geographic camera application is explicit');
const source = match[0].slice(0, -'\n\nasync function boot'.length);
function setup() {
  const actor = Object.freeze({ x: 7, y: 8, z: 9 }), renderer = Object.freeze({ marker: 17 });
  const state = { Math, cameraMode: 'sphere', freeCamPos: {}, freeCamForward: {}, freeCamRight: {}, freeCamUp: {},
    freeCamVel: { x: 1, y: 2, z: 3 }, yawVel: 4, pitchVel: 5, rollVel: 6,
    forceResetAccumulation: false, lastRayCamState: {}, syncs: 0, toggles: 0,
    actor, rhi: renderer, simulationDate: new Date(0), enableSun: false,
    sunElevation: 12, sunAzimuth: 34, enableSunCheckbox: { checked: false },
    sunElevationSlider: { value: '' }, sunAzimuthSlider: { value: '' },
    skyRotationFromDate: () => 0 };
  state.syncFreeCameraAngles = () => state.syncs++;
  state.updateCameraModeToggle = () => state.toggles++;
  vm.createContext(state); vm.runInContext(source, state);
  return { state, actor, renderer };
}
function view() {
  return { eye: { x: 6371000.123456789, y: -12345.6789012345, z: 91.125 },
    forward: { x: 0, y: -1, z: 0 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 0, z: 1 }, sunDirection: null };
}

test('shared boot/live camera path preserves f64 pose, clears motion/history and never changes actor/RHI', () => {
  const { state, actor, renderer } = setup(), pose = view(); state.pose = pose;
  vm.runInContext('applyGeographicFreeCamera(pose)', state);
  assert.equal(state.cameraMode, 'free'); assert.equal(state.freeCamPos.x, pose.eye.x);
  assert.deepEqual({ ...state.freeCamPos }, pose.eye); assert.deepEqual({ ...state.freeCamForward }, pose.forward);
  assert.deepEqual({ ...state.freeCamRight }, pose.right); assert.deepEqual({ ...state.freeCamUp }, pose.up);
  assert.notEqual(state.freeCamPos, pose.eye); pose.eye.x = 0; assert.notEqual(state.freeCamPos.x, 0);
  assert.deepEqual({ ...state.freeCamVel }, { x: 0, y: 0, z: 0 });
  assert.deepEqual([state.yawVel, state.pitchVel, state.rollVel], [0, 0, 0]);
  assert.equal(state.forceResetAccumulation, true); assert.equal(state.lastRayCamState, null);
  assert.equal(state.actor, actor); assert.equal(state.rhi, renderer); assert.equal(state.syncs, 1); assert.equal(state.toggles, 1);
  assert.deepEqual([state.sunElevation, state.sunAzimuth, state.enableSun], [12, 34, false]);
});

test('explicit boot daylight remains supported but live waypoints do not re-author sunlight', () => {
  const { state } = setup(); state.pose = view(); state.pose.sunDirection = { x: 0, y: 1, z: 0 };
  vm.runInContext('applyGeographicFreeCamera(pose)', state);
  assert.equal(state.sunElevation, 90); assert.equal(state.sunAzimuth, 0); assert.equal(state.enableSun, true);
  assert.equal(state.enableSunCheckbox.checked, true); assert.equal(state.sunElevationSlider.value, '90');
  state.pose = view(); vm.runInContext('applyGeographicFreeCamera(pose)', state);
  assert.equal(state.sunElevation, 90); assert.equal(state.sunAzimuth, 0); assert.equal(state.syncs, 2);
});

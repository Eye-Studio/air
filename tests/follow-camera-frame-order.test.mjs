import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildPlayerCameraContract, playerCameraRustSource } from '../native/tools/export-player-camera.mjs';

const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8');
const app = read('env/browser/app.js');
const start = app.indexOf('  const rotAccel = 480.0;');
const end = app.indexOf('  // ==== камера ====', start);
assert.ok(start > 0 && end > start);
const rotation = app.slice(start, end);
const scope = { window: {} };
vm.runInNewContext(read('engine/world.js'), scope);
vm.runInNewContext(read('engine/camera.js'), scope);
const camera = scope.window.EngineCamera.createCameraTools({ math: scope.window.EngineWorld,
  world: { gravityBody: {}, getBodyUp: () => ({ x: 0, y: 1, z: 0 }) } });
vm.runInNewContext(read('engine/player.js'), scope);
const origin = { x: 0, y: 0, z: 0 };

function step(overrides = {}) {
  const context = { Math, dt: 1 / 60, keys: {}, cameraMode: 'ball',
    camYaw: 180, camPitch: -5, yawVel: 0, pitchVel: 0,
    yawView: 180, pitchView: -5, rollView: 0,
    enableHandheld: false, handheldYawOffset: .1, handheldPitchOffset: -.2, ...overrides };
  vm.runInNewContext(rotation, context);
  return context;
}

function placement(state) {
  const basis = camera.getBallCameraBasis(origin, state.yawView, state.pitchView, state.rollView);
  const eye = Object.fromEntries(['x', 'y', 'z'].map(k => [k, -basis.forward[k] * 2.552]));
  return { eye, basis };
}

test('actual frame integrates angles once before boom, interest, autofocus and render', () => {
  const boom = app.indexOf('const thirdPersonRig = playerCtrl.getThirdPersonRig', end);
  const interest = app.indexOf('const planetViewInterest =', boom);
  const focus = app.indexOf('const fwd = normalize3(renderBasis.forward)', interest);
  assert.ok(end < boom && boom < interest && interest < focus);
  const tail = app.slice(end, app.indexOf('const skyRotation =', focus));
  assert.doesNotMatch(tail, /camYaw\s*\+=|camPitch\s*\+=|renderBasis\s*=\s*getBallCameraBasis/);
  assert.equal(app.split('camYaw += yawVel * dt;').length, 2);
  assert.equal(app.split('camPitch += pitchVel * dt;').length, 2);
});

test('same-frame rotating boom agrees with the rendered basis; old order has a concrete offset', () => {
  let greatestOldError = 0;
  for (const dt of [1 / 120, 1 / 60, .05]) for (const code of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
    const before = { yawView: 180, pitchView: -5, rollView: 0 };
    const current = step({ dt, keys: { [code]: true }, yawVel: 140, pitchVel: 140 });
    const next = placement(current), old = placement(before);
    const expected = Object.fromEntries(['x', 'y', 'z'].map(k => [k, -next.basis.forward[k] * 2.552]));
    assert.deepEqual(next.eye, expected);
    greatestOldError = Math.max(greatestOldError, Math.hypot(...['x', 'y', 'z'].map(k => old.eye[k] - expected[k])));
  }
  assert.ok(greatestOldError > .3, 'late integration must fail this moving-camera witness');
});

test('pitch is clamped before its sole view basis, including handheld offsets', () => {
  for (const sign of [-1, 1]) for (const enableHandheld of [false, true]) {
    const result = step({ camPitch: sign * 88, pitchVel: sign * 140,
      dt: .05, keys: { [sign > 0 ? 'ArrowUp' : 'ArrowDown']: true }, enableHandheld });
    assert.equal(result.camPitch, sign * 89);
    assert.equal(result.pitchView, sign * 89 + (enableHandheld ? -.2 : 0));
    assert.equal(result.yawView, result.camYaw + (enableHandheld ? .1 : 0));
  }
});

test('idle/frozen and free-mode angle semantics are retained', () => {
  assert.equal(step({ dt: 0, keys: { ArrowLeft: true }, yawVel: 5 }).camYaw, 180);
  assert.equal(step().camYaw, 180);
  const free = step({ cameraMode: 'free', yawVel: 10, pitchVel: -10,
    yawView: 35, pitchView: 17, keys: { ArrowLeft: true } });
  assert.equal(free.yawView, 35); assert.equal(free.pitchView, 17);
  assert.equal(free.camYaw, 180); assert.equal(free.camPitch, -5);
  assert.equal(free.yawVel, 9); assert.equal(free.pitchVel, -9);
});

test('character rig targets mid-height from feet, not body-centre plus another radius', () => {
  const m = scope.window.EngineWorld;
  for (const height of [1.5, 1.7016573785804212, 1.76, 2]) for (const radius of [.2, .36, .5]) {
    const position = { x: 20, y: 100 + radius, z: -30 }, up = { x: 0, y: 1, z: 0 };
    const controller = scope.window.EnginePlayer.createPlayerController({ playerIndex: 0,
      playerSphere: { radius }, spheres: [], world: {}, math: m, camera });
    controller.setCharacterLayer({ ready: true, getPhysicsProfile: () => ({ height }) });
    const rig = controller.getThirdPersonRig(position, up);
    const targetHeight = position.y + rig.heightOffset - 100;
    assert.ok(Math.abs(targetHeight - height * .5) < 1e-12);
    assert.equal(rig.distBack, Math.max(height * 1.7, 2.45));
    // At the actual half-NDC ray projection and 70deg parameter, allow both
    // endpoints to fit with a margin even at the ordinary -5deg orbit pitch.
    const basis = camera.getBallCameraBasis(position, 180, -5);
    const target = { x: position.x, y: 100 + height * .5, z: position.z };
    const eye = Object.fromEntries(['x', 'y', 'z'].map(k => [k, target[k] - basis.forward[k] * rig.distBack]));
    for (const y of [100, 100 + height]) {
      const v = { x: position.x - eye.x, y: y - eye.y, z: position.z - eye.z };
      const zView = m.dot3(v, basis.forward), yView = m.dot3(v, basis.up);
      const ndcY = 2 * yView / (zView * Math.tan(70 * Math.PI / 360));
      assert.ok(Math.abs(ndcY) < .9, 'body endpoints require visible framing margin');
    }
  }
});

test('native rig and dimensions are generated from the actual game controller', () => {
  const contract = buildPlayerCameraContract();
  assert.equal(contract.RADIUS, scope.window.EnginePlayer.COLLISION_RADIUS);
  assert.equal(contract.HEIGHT, scope.window.EnginePlayer.HEIGHT);
  assert.equal(contract.CAMERA_DISTANCE, Math.max(contract.HEIGHT * 1.7, 2.45));
  assert.equal(contract.CAMERA_HEIGHT_OFFSET, contract.HEIGHT * .5 - contract.RADIUS);
  assert.ok(Math.abs(contract.CAMERA_ANCHOR_OFFSET - (contract.HEIGHT * .82 - contract.RADIUS)) < 1e-15);
  for (const [name, value] of Object.entries(contract))
    assert.ok(playerCameraRustSource().includes(`pub const ${name}: f64 = ${Number.isInteger(value) ? value.toFixed(1) : value};`));
  const native = read('native/src/camera.rs');
  for (const [field, name] of [['anchor', 'CAMERA_ANCHOR_OFFSET'], ['distance', 'CAMERA_DISTANCE'],
    ['height_offset', 'CAMERA_HEIGHT_OFFSET'], ['min_distance', 'CAMERA_MIN_DISTANCE']])
    assert.match(native, new RegExp(`${field}: [^\\n]*${name}`));
  assert.match(read('native/src/scene/player_shape.rs'), /include!.*player-camera-contract\.rs/);
  assert.match(read('native/build.rs'), /export-player-camera\.mjs/);
});

test('live follow diagnostics are explicit loopback-only and bounded', () => {
  const begin = app.indexOf('const followCameraQAParams =');
  const finish = app.indexOf('let followCameraQASample', begin);
  const policy = app.slice(begin, finish);
  const enabled = (hostname, search) => new Function('location', 'framePerfEnabled',
    policy + '\nreturn followCameraQA;')({ hostname, search }, new URLSearchParams(search).get('framePerf') === '1');
  assert.equal(enabled('localhost', '?framePerf=1&followCameraQA=1'), true);
  for (const hostname of ['airengine.tech', '192.168.2.80'])
    assert.equal(enabled(hostname, '?framePerf=1&followCameraQA=1'), false);
  for (const search of ['', '?framePerf=1', '?framePerf=0&followCameraQA=1', '?framePerf=1&followCameraQA=1&followCameraQA=1'])
    assert.equal(enabled('localhost', search), false);
  assert.match(app, /\+\+followCameraQAFrames <= 4/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { JSDOM } from 'jsdom';
import { installCameraMotionQA } from '../env/browser/camera-motion-qa.mjs';
import { createGeographicView } from '../env/browser/geographic-view.mjs';

const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const start = app.indexOf('  const freeKeys = cameraMotionQA?.sample(');
const end = app.indexOf('  const moveInput = playerCtrl.collectMoveInput(', start);
assert.ok(start >= 0 && end > start);
const control = app.slice(start, end);

function host(cameraMotionQA = null) {
  const shared = vm.createContext({ window: {} });
  for (const name of ['world', 'camera']) {
    vm.runInContext(readFileSync(new URL('../engine/' + name + '.js', import.meta.url), 'utf8'), shared);
  }
  const tools = shared.window.EngineCamera.createCameraTools({ math: shared.window.EngineWorld, world: {
    getBodyUp: () => ({ x: 0, y: 1, z: 0 }), gravityBody: { radius: 6371000, center: { x: 0, y: 0, z: 0 } },
  } });
  const initial = createGeographicView('?geoLat=22.96&geoLon=.05&geoHeight=400&geoPitch=-55',
    shared.window.EngineWorld, { radius: 6371000, center: { x: 0, y: 0, z: 0 } });
  const c = vm.createContext({ cameraMotionQA, cameraMode: 'free', keys: {}, dt: 1 / 60,
    freeCamPos: { ...initial.eye }, freeCamVel: { x: 0, y: 0, z: 0 },
    freeCamForward: { ...initial.forward }, freeCamRight: { ...initial.right }, freeCamUp: { ...initial.up },
    yawVel: 0, pitchVel: 0, rollVel: 0, yawView: 0, pitchView: 0, rollView: 0,
    forceResetAccumulation: false, rocketWorld: null, dot3: shared.window.EngineWorld.dot3,
  });
  const basis = {};
  for (const [name, field] of [['forward', 'freeCamForward'], ['right', 'freeCamRight'], ['up', 'freeCamUp']]) {
    Object.defineProperty(basis, name, { get: () => c[field], set: value => { c[field] = value; } });
  }
  c.rotateFreeCamera = (...angles) => tools.rotateFreeCamera(basis, ...angles);
  c.syncFreeCameraAngles = () => tools.syncFreeCameraAngles(basis);
  const tick = vm.runInContext(`() => { ${control} }`, c);
  const snapshot = () => JSON.parse(JSON.stringify({ position: c.freeCamPos, velocity: c.freeCamVel,
    forward: c.freeCamForward, right: c.freeCamRight, up: c.freeCamUp,
    yawVel: c.yawVel, pitchVel: c.pitchVel, rollVel: c.rollVel,
    yaw: c.yawView, pitch: c.pitchView, roll: c.rollView }));
  return { c, tick, snapshot };
}

test('ordinary free controls are bit-identical with absent and pass-through QA input', () => {
  const ordinary = host(), passthrough = host({ sample: ({ keys }) => keys });
  for (let frame = 0; frame < 96; frame++) {
    const keys = Object.freeze(frame < 24 ? { KeyD: true } : frame < 48 ? { KeyW: true, ArrowRight: true }
      : frame < 72 ? { ArrowLeft: true, ShiftLeft: true } : {});
    ordinary.c.keys = keys; passthrough.c.keys = keys;
    ordinary.tick(); passthrough.tick();
    assert.deepEqual(passthrough.snapshot(), ordinary.snapshot());
  }
});

test('actual visible motion driver advances normal controller without teleporting or resetting history', () => {
  const dom = new JSDOM('<body></body>', { url: 'https://localhost/?scene=earth&framePerf=1&cameraMotionQA=1' });
  const abort = new AbortController();
  const driver = installCameraMotionQA({ location: dom.window.location, document: dom.window.document, signal: abort.signal });
  const h = host(driver), keys = Object.freeze({}); h.c.keys = keys;
  const before = h.snapshot();
  dom.window.document.querySelector('button').click();
  for (let frame = 0; frame < 48; frame++) {
    h.tick();
    assert.equal(h.c.keys, keys);
    assert.equal(h.c.forceResetAccumulation, false);
    for (const vector of [h.c.freeCamPos, h.c.freeCamVel, h.c.freeCamForward]) {
      assert.ok(Object.values(vector).every(Number.isFinite));
    }
    const cross = {
      x: h.c.freeCamForward.y * h.c.freeCamRight.z - h.c.freeCamForward.z * h.c.freeCamRight.y,
      y: h.c.freeCamForward.z * h.c.freeCamRight.x - h.c.freeCamForward.x * h.c.freeCamRight.z,
      z: h.c.freeCamForward.x * h.c.freeCamRight.y - h.c.freeCamForward.y * h.c.freeCamRight.x,
    };
    assert.ok(cross.x * h.c.freeCamUp.x + cross.y * h.c.freeCamUp.y + cross.z * h.c.freeCamUp.z > .999999);
  }
  const status = JSON.parse(dom.window.document.getElementById('cameraMotionQAStatus').textContent);
  assert.equal(status.state, 'complete'); assert.equal(status.inputTicks, 48);
  assert.notDeepEqual(h.snapshot().position, before.position);
  assert.notDeepEqual(h.snapshot().forward, before.forward);
  assert.ok(Math.hypot(...Object.values(h.c.freeCamVel)) > 0, 'ordinary damping, not a forced velocity reset');
  h.c.keys = { KeyW: true }; h.tick();
  assert.notDeepEqual(h.snapshot().position, before.position);
  abort.abort(); assert.equal(dom.window.document.getElementById('cameraMotionQA'), null);
  dom.window.close();
});

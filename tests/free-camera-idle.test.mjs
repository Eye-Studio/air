import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ window: {} });
for (const name of ['world', 'camera']) vm.runInContext(readFileSync(new URL('../engine/' + name + '.js', import.meta.url), 'utf8'), context);
const math = context.window.EngineWorld;
const tools = context.window.EngineCamera.createCameraTools({ math, world: {
  getBodyUp: () => ({ x: 0, y: 1, z: 0 }), gravityBody: { radius: 6371000, center: { x: 0, y: 0, z: 0 } },
} });
const copy = state => JSON.parse(JSON.stringify(state));
function pose() {
  return { forward: { x: -.000008032, y: -.39073112848927366, z: -.9205048534524403 },
    right: { x: -1, y: -1.0164395367051604e-20, z: .0000087266 },
    up: { x: -.0000034098, y: .9205048534524403, z: -.39073112848927366 } };
}

test('idle and subthreshold free-camera updates preserve exact basis values and object identity', () => {
  const state = pose(), before = copy(state), references = [state.forward, state.right, state.up];
  for (let i = 0; i < 1000; i++) {
    tools.rotateFreeCamera(state, 0, -0, 0);
    tools.rotateFreeCamera(state, 1e-8, -1e-8, 1e-10);
    tools.syncFreeCameraAngles(state);
  }
  for (const [i, key] of ['forward', 'right', 'up'].entries()) {
    assert.equal(state[key], references[i]);
    assert.deepEqual(state[key], before[key]);
  }
});

test('effective free-camera turns still rotate and repair the orthonormal basis', () => {
  for (const axis of [0, 1, 2]) {
    const state = pose(), before = copy(state), angles = [0, 0, 0]; angles[axis] = .01;
    tools.rotateFreeCamera(state, ...angles);
    assert.notDeepEqual(copy(state), before);
    for (const key of ['forward', 'right', 'up']) assert.ok(Math.abs(Math.hypot(...Object.values(state[key])) - 1) < 1e-12);
    for (const [a, b] of [['forward','right'],['forward','up'],['right','up']]) assert.ok(Math.abs(math.dot3(state[a], state[b])) < 1e-12);
  }
});

test('explicit orthonormalization remains available independently of input updates', () => {
  const state = pose(), before = state.right;
  tools.orthonormalizeFreeCamera(state);
  assert.notEqual(state.right, before);
  assert.ok(Math.abs(math.dot3(state.right, state.up)) < 1e-12);
});

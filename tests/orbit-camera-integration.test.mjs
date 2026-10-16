import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('orbit ramp, cap, reversal and release are independent of frame partition', () => {
  const ctx = vm.createContext({ window: {} });
  vm.runInContext(readFileSync(new URL('../engine/camera.js', import.meta.url), 'utf8'), ctx);
  const step = ctx.window.EngineCamera.stepOrbitAxis;
  function replay(hz) {
    let velocity = 0, angle = 0;
    for (const input of [1, -1, 0, 1, 0]) {
      for (let i = 0; i < hz; i++) {
        const result = step(velocity, input, 1 / hz);
        velocity = result.velocity;
        angle += result.angle;
      }
    }
    return { velocity, angle };
  }
  const expected = replay(60);
  for (const hz of [20, 30, 144, 240]) {
    const actual = replay(hz);
    assert.ok(Math.abs(actual.angle - expected.angle) < 1e-9, `angle at ${hz} FPS`);
    assert.ok(Math.abs(actual.velocity - expected.velocity) < 1e-9, `velocity at ${hz} FPS`);
  }
  const one = step(80, -1, 0.043);
  const first = step(80, -1, 0.011);
  const second = step(first.velocity, -1, 0.032);
  assert.ok(Math.abs(one.angle - first.angle - second.angle) < 1e-12);
  assert.equal(step(80, 1, 0).angle, 0);
});

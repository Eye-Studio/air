import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const ctx = vm.createContext({ window: {} });
vm.runInContext(readFileSync(new URL('../engine/camera.js', import.meta.url), 'utf8'), ctx);
const step = ctx.window.EngineCamera.stepOrbitPitch;
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test('pitch contact discards outward speed and reverses immediately at both bounds', () => {
  for (const sign of [-1, 1]) {
    let state = { position: sign * 88, velocity: sign * 140 };
    for (let i = 0; i < 60; i++) state = step(state.position, state.velocity, sign, 1 / 60);
    assert.equal(state.position, sign * 89);
    assert.equal(state.velocity, 0);
    const release = step(state.position, state.velocity, 0, 1 / 60);
    assert.equal(release.position, state.position);
    const reverse = step(state.position, state.velocity, -sign, 1 / 60);
    assert.ok(reverse.position * sign < 89);
    assert.ok(reverse.velocity * sign < 0);
  }
});

test('pitch bound contact is invariant across frames including within-frame reversal', () => {
  for (const sign of [-1, 1]) {
    for (const initial of [
      { position: sign * 89, velocity: sign * 10 },
      { position: sign * 88.95, velocity: sign * 10 },
      { position: sign * 88, velocity: sign * 140 },
      { position: sign * 89, velocity: -sign * 10 },
    ]) {
      for (const input of [-1, 0, 1]) {
        const expected = step(initial.position, initial.velocity, input, 0.5);
        for (const hz of [20, 30, 60, 144, 240]) {
          let actual = initial;
          for (let i = 0; i < hz / 2; i++) actual = step(actual.position, actual.velocity, input, 1 / hz);
          close(actual.position, expected.position);
          close(actual.velocity, expected.velocity);
        }
        let split = step(initial.position, initial.velocity, input, 0.011);
        split = step(split.position, split.velocity, input, 0.489);
        close(split.position, expected.position);
        close(split.velocity, expected.velocity);
      }
    }
  }
});

test('bounded pitch agrees with unbounded integration away from contact', () => {
  for (const velocity of [-140, -10, 0, 10, 140]) {
    for (const input of [-1, 0, 1]) {
      const actual = step(0, velocity, input, 0.3);
      const expected = ctx.window.EngineCamera.stepOrbitAxis(velocity, input, 0.3);
      close(actual.position, expected.angle);
      close(actual.velocity, expected.velocity);
    }
  }
});

test('grazing reversal preserves the intended expression grouping across hosts', () => {
  const state = step(88.99860993830774, 1.1551879607141018, -1, 0.05);
  close(state.position, 88.45636933634344);
  close(state.velocity, -22.844812039285898);
});

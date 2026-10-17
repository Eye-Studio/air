import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

test('browser orbit clock retains slow-frame time before actor clamp and freezes QA', () => {
  const context = vm.createContext({window: {}, precisionQA: false, precisionQAView: ''});
  vm.runInContext(readFileSync(new URL('../engine/camera.js', import.meta.url), 'utf8'), context);
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const start = app.indexOf('  const orbitDt =');
  const end = app.indexOf('  if (dt > 0) {', start);
  assert.ok(start >= 0 && end > start);
  const clock = new vm.Script(`{${app.slice(start, end)} result = {dt, orbitDt};}`);
  for (const elapsed of [1 / 240, 0.05, 0.08, 0.12, 0.25]) {
    context.dt = elapsed;
    clock.runInContext(context);
    assert.equal(context.result.orbitDt, elapsed);
    assert.equal(context.result.dt, Math.min(elapsed, 0.05));
  }
  for (const elapsed of [0, -1, 0.251, 5, NaN, Infinity]) {
    assert.equal(context.window.EngineCamera.orbitFrameDt(elapsed), 0);
  }
  context.precisionQA = true;
  context.dt = 0.08;
  clock.runInContext(context);
  assert.equal(context.result.orbitDt, 0);
});

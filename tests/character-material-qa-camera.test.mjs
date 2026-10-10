import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('material QA observes the front visor without changing benchmark camera sides', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const expression = app.match(/const viewSide = (.*);/);
  assert.ok(expression, 'Camera-side selection must exist');
  const side = precisionQAView => vm.runInNewContext(expression[1], { precisionQAView });
  for (const view of ['lab-albedo', 'lab-visor-mask', 'lab-normal-view', 'lab-back']) {
    assert.equal(side(view), -1, view);
  }
  for (const view of ['lab-front', 'lab-turn']) assert.equal(side(view), 1, view);
  assert.match(app, /if \(precisionQAView\.startsWith\('lab-'\)\)/);
  assert.match(app, /\['localhost', '127\.0\.0\.1', '\[::1\]'\]\.includes\(location\.hostname\)/);
});

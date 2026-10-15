import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

test('material QA places the eye on the authored forward side', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const expression = app.match(/const viewSide = (.*);/);
  assert.ok(expression, 'Camera-side selection must exist');
  const side = precisionQAView => vm.runInNewContext(expression[1], { precisionQAView });
  for (const view of ['lab-albedo', 'lab-visor-mask', 'lab-normal-view', 'lab-back']) {
    assert.equal(side(view), 1, view);
  }
  for (const view of ['lab-front', 'lab-turn']) assert.equal(side(view), -1, view);
  assert.match(app, /if \(precisionQAView\.startsWith\('lab-'\)\)/);
  assert.match(app, /\['localhost', '127\.0\.0\.1', '\[::1\]'\]\.includes\(location\.hostname\)/);
});

test('all QA look-at camera assignments preserve the ordinary camera handedness', () => {
  const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
  const assignments = [...app.matchAll(/freeCamRight = (.*);\r?\n\s*freeCamUp = (.*);/g)];
  assert.equal(assignments.length, 6, 'initial, lab, lamp radiometry, lake, orbit and warm lake switcher');
  const cross3 = (a, b) => ({
    x: a.y*b.z-a.z*b.y, y: a.z*b.x-a.x*b.z, z: a.x*b.y-a.y*b.x,
  });
  const dot = (a, b) => a.x*b.x+a.y*b.y+a.z*b.z;
  const normalize3 = v => {
    const length = Math.hypot(v.x,v.y,v.z);
    return {x:v.x/length,y:v.y/length,z:v.z/length};
  };
  for (const [, rightExpression, upExpression] of assignments) {
    for (const direction of [{x:0,y:0,z:1},{x:1,y:.4,z:-.7}]) {
      const forward = normalize3(direction);
      const up = {x:0,y:1,z:0};
      const ctx = {freeCamForward:forward,startFrame:{up},pose:{up},cross3,normalize3};
      vm.runInNewContext('freeCamRight = '+rightExpression+'; freeCamUp = '+upExpression+';',ctx);
      assert.ok(dot(ctx.freeCamRight,cross3(ctx.freeCamUp,forward)) > .999999,
        'QA must not mirror the raster view while ordinary views remain unmirrored');
      assert.ok(dot(ctx.freeCamUp,up) > 0, 'look-at up stays upright');
    }
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('  const fwd = normalize3(renderBasis.forward);');
const end = source.indexOf('  if (dt > 0) {\n    const fovInput', start);
assert.ok(start > 0 && end > start);
const step = source.slice(start, end);

function fixture() {
  const calls = [];
  const c = {
    autoFocus: false, manualFocusDist: 7, focusInitialized: false, currentFocusDist: 0,
    dt: 0, renderBasis: { forward: { x: 0, y: 0, z: 1 } }, viewCamPos: { x: 1, y: 2, z: 3 },
    normalize3: v => v, MAX_SPHERES: 2, PLAYER_INDEX: 0,
    spheres: [{ pos: {}, radius: 1 }, { pos: {}, radius: 2 }, { pos: {}, radius: 3 }],
    sceneObjects: [{ type: 'box' }, { type: 'other' }], gravityBody: { center: {}, radius: 99 },
    cameraMode: 'free', precisionQA: false, thirdPerson: true, enableStereo: false,
    playerCtrl: { characterLayer: {}, getVisibilityFlags() {
      calls.push('visibility'); return { showCharacterLayer: true, hidePlayerSphere: true };
    } }, characterAnimUI: { syncVisibility() { calls.push('animation'); } },
    intersectSphereJS(ro, rd, pos, radius) { calls.push(['sphere', radius]); return radius === 99 ? 20 : 4; },
    intersectBoxJS() { calls.push(['box']); return 6; },
  };
  vm.createContext(c);
  return { c, calls, run: () => vm.runInContext(`(() => { ${step} })()`, c) };
}

test('manual focus skips all intersection queries without skipping character visibility', () => {
  const f = fixture(); f.run();
  assert.deepEqual(f.calls, ['visibility', 'animation']);
  assert.equal(f.c.currentFocusDist, 7);
  assert.equal(f.c.focusInitialized, true);
  f.c.manualFocusDist = 0.1; f.run();
  assert.equal(f.c.currentFocusDist, 0.5);
});

test('autofocus preserves sphere cap, hidden player, boxes, body and smoothing', () => {
  const f = fixture(); f.c.autoFocus = true; f.run();
  assert.deepEqual(f.calls, ['visibility', 'animation', ['sphere', 2], ['box'], ['sphere', 99]]);
  assert.equal(f.c.currentFocusDist, 4);
  f.c.autoFocus = false; f.c.manualFocusDist = 10; f.run();
  assert.equal(f.c.currentFocusDist, 10);
  f.c.autoFocus = true; f.c.dt = 0.25; f.run();
  assert.equal(f.c.currentFocusDist, 10 + (4 - 10) * (1 - Math.exp(-1)));
});

test('autofocus retains far fallback and minimum focus distance', () => {
  const f = fixture(); f.c.autoFocus = true;
  f.c.intersectSphereJS = f.c.intersectBoxJS = () => Infinity;
  f.run(); assert.equal(f.c.currentFocusDist, 10);
  f.c.focusInitialized = false;
  f.c.intersectSphereJS = () => 0.1;
  f.run(); assert.equal(f.c.currentFocusDist, 0.5);
});

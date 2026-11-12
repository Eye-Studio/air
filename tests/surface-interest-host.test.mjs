import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createSurfaceInterestSampler} from '../engine/terrain/surface-interest-sampler.mjs';
const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8');
const start = app.indexOf('  const planetViewInterest = planetCameraRelief || planetImagery');
const end = app.indexOf('  // Production rays use half-NDC;', start);
assert.ok(start > 0 && end > start);
const window = {};
vm.runInNewContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), {window});

test('actual browser centre-interest block bounds moving-camera IO without changing refreshed geographic results', () => {
  const body = {radius: 6371000, center: {x: 0, y: 0, z: 0}};
  const forward = {x: 0, y: 0, z: -1};
  let calls = 0;
  const sampler = createSurfaceInterestSampler({sample: (...args) => {
    calls++;
    return window.EngineWorld.surfaceViewInterest(...args);
  }});
  let previous;
  for (let frame = 0; frame < 60; frame++) {
    const position = {x: frame * .005, y: 0, z: body.radius + 10};
    const before = calls;
    const actual = vm.runInNewContext(app.slice(start, end) + '\nplanetViewInterest', {
      planetCameraRelief: {}, planetImagery: null, planetViewInterestSampler: sampler,
      viewCamPos: position, renderBasis: {forward}, gravityBody: body,
      planetViewRayQuery: undefined, timeMs: frame * (1000 / 60),
    });
    if (calls !== before) assert.deepEqual(actual, window.EngineWorld.surfaceViewInterest(position, forward, body));
    else assert.deepEqual({...actual}, {...previous});
    previous = actual;
  }
  assert.ok(calls >= 8 && calls <= 10, '100ms IO scheduler, not one ray per display frame');
});

test('actual host does no centre-interest work when neither residency consumer exists', () => {
  const result = vm.runInNewContext(app.slice(start, end) + '\nplanetViewInterest', {
    planetCameraRelief: null, planetImagery: null,
    planetViewInterestSampler: {sample() {throw Error('Unexpected IO work');}},
  });
  assert.equal(result, null);
});

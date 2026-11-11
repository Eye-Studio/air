import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { planDetailImageryDemand } from '../engine/world/detail-imagery-demand.mjs';

const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../engine/world.js', import.meta.url), 'utf8'), scope);
const world = scope.window.EngineWorld;
const app = readFileSync(new URL('../env/browser/app.js', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const end = app.indexOf('  updateTerrainRetryButton();\n  const terrainSample');
const start = app.lastIndexOf('  if (planetImagery) {', end);
assert.ok(start >= 0 && end > start, 'actual imagery host block');
const block = app.slice(start, end);
const body = { radius: 6371000, center: { x: 0, y: 0, z: 0 } };

function run(basis, height = 1000, enabled = true) {
  const position = { x: 0, y: 0, z: body.radius + height };
  const interest = world.surfaceViewInterest(position, basis.forward, body);
  let view;
  vm.runInNewContext(block, {
    framePerf: null, cpuWorldPhases: null,
    performance: { now() { throw Error('Disabled host profiling must not read clocks'); } },
    window: { EngineWorld: world }, viewCamPos: position, renderBasis: basis,
    gravityBody: body, planetViewRayQuery: undefined, planetViewInterest: interest,
    planetImageryViewSampler: world.createSurfaceViewDetailSampler(), timeMs: 0,
    fov: 80, canvas: { width: 1200, height: 800 }, renderHeight: 400,
    planetImagery: enabled ? { update: value => { view = value; } } : null,
  });
  return { view, interest };
}

test('actual imagery host uses real foreground when centre hits beyond the detail range', () => {
  const basis = { forward: { x: 0, y: 1, z: -.02 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: .02, z: 1 } };
  const { view, interest } = run(basis);
  assert.ok(interest.distance > 20000);
  assert.equal(view.allowDetail, true);
  assert.ok(view.height > 0 && view.height < 20000);
  assert.ok(view.latitude !== interest.lat);
  const detail = world.surfaceViewDetailInterest({ x: 0, y: 0, z: body.radius + 1000 }, basis, body,
    { fovDegrees: 80, aspect: 1.5 });
  assert.equal(view.height, detail.interest.distance);
  assert.equal(view.latitude, detail.interest.lat);
  assert.equal(view.longitude, detail.interest.lon);
  assert.equal(view.metresPerPixel, view.height * Math.tan(80 * Math.PI / 360) / 400);
  const plan = planDetailImageryDemand(view);
  assert.ok(plan && plan.tiles.length > 0 && plan.tiles.length <= 8);
});

test('all sky keeps real coarse camera fallback without fabricated detailed coverage', () => {
  const basis = { forward: { x: 0, y: 0, z: 1 }, right: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } };
  const { view, interest } = run(basis);
  assert.equal(view.allowDetail, false);
  assert.equal(view.footprintBounds, null);
  assert.equal(view.height, interest.distance);
  assert.equal(view.latitude, interest.lat);
  assert.equal(run(basis, 1000, false).view, undefined);
});

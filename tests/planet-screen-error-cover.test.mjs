import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlanetScreenErrorCover } from '../engine/terrain/planet-screen-error-cover.mjs';

const radius = 6371000;
const view = (height = 200000) => ({ position: { x: 0, y: 0, z: radius + height },
  forward: { x: 0, y: 0, z: -1 }, width: 1280, height: 720, verticalFovDegrees: 60 });
const source = (minimum = 0, maximum = 0) => ({ generation: 'flat-v1', radius,
  query: () => ({ generation: 'flat-v1', minimum, maximum }) });

test('orbit cover cooks the exact selected stitched topology, not the coarse default', () => {
  const cover = createPlanetScreenErrorCover({ source: source(), relief: { verticalCrs: 3855, sampleHeight: () => 0 }, views: [view()] });
  assert.equal(cover.meshes.length, cover.screenError.plan.cells.length);
  assert.ok(cover.meshes.length > 6 && cover.meshes.length <= 512);
  assert.ok(cover.screenError.maximumPixelError <= .75);
  assert.ok(cover.payloadBytes <= cover.upperPayloadBytes);
  assert.equal(cover.gpuAdmitted, false);
  assert.equal(cover.visibilityCertified, false);
  assert.equal(cover.normalsCertified, false);
  assert.ok(cover.meshes.some(m => Object.values(m.edgeRefinement).some(Boolean)));
});
test('failed screen-error planning samples no render geometry and publishes no partial cover', () => {
  let samples = 0;
  assert.throws(() => createPlanetScreenErrorCover({ source: source(),
    relief: { verticalCrs: 3855, sampleHeight: () => { samples++; return 0; } }, views: [view()], maxLeaves: 6 }), /budget/);
  assert.equal(samples, 0);
});
test('unresolved whole-cell height ranges cannot silently become flat geometry', () => {
  let samples = 0;
  assert.throws(() => createPlanetScreenErrorCover({ source: source(-1000, 1000),
    relief: { verticalCrs: 3855, sampleHeight: () => { samples++; return 0; } }, views: [view(2)], maxLeaves: 64 }), /budget/);
  assert.equal(samples, 0);
});

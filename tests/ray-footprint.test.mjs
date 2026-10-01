import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function loadApi() {
  const ctx = { window: { EngineShaderChunks: {} } };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(root, 'shaders/webgpu/ray-footprint.js'), 'utf8'), ctx, {
    filename: 'shaders/webgpu/ray-footprint.js',
  });
  return ctx.window.EngineRayFootprint;
}

test('primary spread is full-width 2*tan(fovY/2)/resY; origin width is zero not spread', () => {
  const api = loadApi();
  const fov = Math.PI / 2;
  const resY = 1080;
  const spread = api.rayPrimaryAngularSpread(fov, resY);
  assert.ok(spread > 0);
  assert.equal(spread, (2 * Math.tan(fov * 0.5)) / resY);
  const cone = api.rayPrimaryCone(spread);
  assert.equal(cone.width, 0);
  assert.equal(cone.spread, spread);
  // Candidate confusion: size-at-distance(0) is 0; that value is width, not spread.
  assert.notEqual(cone.width, cone.spread);
});

test('advance width += distance * spread; half-width is a different convention', () => {
  const api = loadApi();
  const spread = api.rayPrimaryAngularSpread(Math.PI / 3, 720);
  const at10 = api.rayAdvanceCone(api.rayPrimaryCone(spread), 10);
  assert.ok(Math.abs(at10.width - 10 * spread) < 1e-12);
  assert.equal(api.HALF_WIDTH_SPREAD_SCALE, 0.5);
  assert.equal(api.FULL_WIDTH_CONVENTION, true);
  assert.ok(Math.abs(spread * api.HALF_WIDTH_SPREAD_SCALE - Math.tan((Math.PI / 3) * 0.5) / 720) < 1e-12);
});

test('planar reflection preserves width/spread; segmented path matches straight primary', () => {
  const api = loadApi();
  const spread = api.rayPrimaryAngularSpread((75 * Math.PI) / 180, 1440);
  const primary = api.rayPrimaryCone(spread);
  const d1 = 3.25;
  const d2 = 11.5;
  const straight = api.rayAdvanceCone(primary, d1 + d2);
  const mid = api.rayAdvanceCone(primary, d1);
  const reflected = api.rayPlanarReflectCone(mid);
  assert.equal(reflected.width, mid.width);
  assert.equal(reflected.spread, mid.spread);
  const segmented = api.rayAdvanceCone(reflected, d2);
  assert.ok(Math.abs(segmented.width - straight.width) < 1e-12);
  assert.equal(segmented.spread, straight.spread);
});

test('surface graze, UV gradients, map dimensions, near LOD0, finite guards', () => {
  const api = loadApi();
  const spread = api.rayPrimaryAngularSpread(Math.PI / 2, 1080);
  const nearCone = api.rayAdvanceCone(api.rayPrimaryCone(spread), 0.25);
  const near = api.raySurfaceLodFromCone(nearCone, 1, 0.1, 0.1, 256, 256);
  assert.ok(near.lod < 0.5, `near lod ${near.lod}`);

  const farCone = api.rayAdvanceCone(api.rayPrimaryCone(spread), 40);
  const frontal = api.raySurfaceLodFromCone(farCone, 1, 1, 1, 1024, 1024);
  const graze = api.raySurfaceLodFromCone(farCone, 0.01, 1, 1, 1024, 1024);
  assert.ok(graze.lod > frontal.lod);

  const aniso = api.raySurfaceLodFromCone(farCone, 1, 4, 0.2, 2048, 256);
  assert.ok(aniso.texels.u > aniso.texels.v * 10);
  assert.equal(aniso.lod, api.rayLodFromTexels(aniso.texels.u, aniso.texels.v));

  const degenerate = api.raySurfaceLodFromCone(
    api.rayPrimaryCone(Number.NaN),
    Number.POSITIVE_INFINITY,
    Number.NaN,
    0,
    0,
    -3
  );
  assert.ok(Number.isFinite(degenerate.lod));
  assert.ok(degenerate.lod >= 0);
});

test('module distinguishes isotropic cone from unsupported curved/refraction differentials', () => {
  const api = loadApi();
  const wgsl = api.createRayFootprintWGSL();
  assert.match(wgsl, /struct RayCone/);
  assert.match(wgsl, /fn rayPrimaryAngularSpread/);
  assert.match(wgsl, /fn rayAdvanceCone/);
  assert.match(wgsl, /fn rayPlanarReflectCone/);
  assert.match(wgsl, /fn rayProjectedFootprint/);
  assert.match(wgsl, /fn rayLodFromTexels/);
  assert.match(wgsl, /fn rayCurvedRefractionUnsupported/);
  assert.match(wgsl, /Conservative isotropic cone/);
  assert.doesNotMatch(wgsl, /uFov\(/);
  assert.doesNotMatch(wgsl, /uResolution\(/);
  assert.doesNotMatch(wgsl, /FrameUniforms/);
  assert.equal(api.CURVED_REFRACTION, 'unsupported');
  assert.ok(api.createRayFootprintWGSL === api.createRayFootprintWGSL);
});

test('golden cases cover zero width, segmented reflection, anisotropy, narrow dims', () => {
  const api = loadApi();
  const gold = api.rayFootprintGoldenCases();
  assert.ok(gold.spread > 0);
  assert.equal(gold.cases[0].expected[0], 0);
  assert.equal(gold.cases[0].expected[1], gold.spread);
  assert.ok(Math.abs(gold.cases[1].expected[0] - gold.cases[2].expected[0]) < 1e-12);
  assert.ok(gold.cases[4].expected[0] !== gold.cases[4].expected[1]);
  assert.ok(gold.cases[5].expected[0] < gold.cases[5].expected[1]);
  for (const c of gold.cases) {
    assert.equal(c.expected.length, 4);
    assert.ok(c.expected.every((v) => Number.isFinite(v)));
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function loadCloudApi() {
  const ctx = { window: { EngineShaderChunks: {} } };
  vm.createContext(ctx);
  vm.runInContext(readFileSync(join(root, 'shaders/webgpu/ray-footprint.js'), 'utf8'), ctx, {
    filename: 'shaders/webgpu/ray-footprint.js',
  });
  vm.runInContext(readFileSync(join(root, 'shaders/webgpu/ray-clouds.js'), 'utf8'), ctx, {
    filename: 'shaders/webgpu/ray-clouds.js',
  });
  return ctx.window.EngineRayClouds;
}

test('800 km limb footprint exceeds ~10 km cloud layer and requests compact radial coverage', () => {
  const api = loadCloudApi();
  const golden = api.cloudPrimaryGateGoldenCases();
  assert.ok(golden.orbital800kmRes400.filterActive);
  assert.ok(golden.orbital800kmRes400.footprintGate);
  assert.ok(
    golden.orbital800kmRes400.footprintM
      > golden.orbital800kmRes400.layerThickness * api.CLOUD_PRIMARY_PIXEL_LAYER_FRAC,
  );
  assert.ok(golden.orbital800kmRes400.pixelCoverage < 1);
  assert.ok(golden.orbital800kmRes400.pixelCoverage >= api.CLOUD_PRIMARY_PIXEL_COVERAGE_MIN);
  assert.equal(golden.branchBudgetMaxIntegrationsPerPixel, 1);
  assert.equal(golden.depthSamplesPerIntegration, 3);
});

test('finer resolution and interior nadir keep unit coverage without extra marches', () => {
  const api = loadCloudApi();
  const coarse = api.cloudPrimaryPixelFilterGate({
    camHeightM: 800_000,
    cloudBottomM: 2000,
    cloudTopM: 12_000,
    fovDeg: 120,
    resY: 400,
    rayMuUp: 0.12,
    cloudPathM: 18_000,
    cloudMidDistM: 750_000,
  });
  const fine = api.cloudPrimaryPixelFilterGate({
    camHeightM: 800_000,
    cloudBottomM: 2000,
    cloudTopM: 12_000,
    fovDeg: 120,
    resY: 1600,
    rayMuUp: 0.12,
    cloudPathM: 18_000,
    cloudMidDistM: 750_000,
  });
  const nadir = api.cloudPrimaryPixelFilterGate({
    camHeightM: 5000,
    cloudBottomM: 2000,
    cloudTopM: 12_000,
    fovDeg: 75,
    resY: 1080,
    rayMuUp: 0.95,
    cloudPathM: 8000,
    cloudMidDistM: 12_000,
  });
  assert.ok(coarse.footprintM > fine.footprintM * 3.5);
  assert.ok(coarse.filterActive);
  const gateFootprint = coarse.layerThickness * api.CLOUD_PRIMARY_PIXEL_LAYER_FRAC;
  assert.ok(Math.abs(coarse.pixelCoverage - gateFootprint / coarse.footprintM) < 1e-9);
  assert.equal(fine.filterActive, false);
  assert.equal(fine.pixelCoverage, 1);
  assert.equal(nadir.filterActive, false);
  assert.equal(nadir.pixelCoverage, 1);
  assert.ok(nadir.interiorNadir);
});

test('mono cloud stratify UV uses symmetric FOV footprint without XR projection tangents', async () => {
  const api = loadCloudApi();
  const wgsl = api.createRayCloudsWGSL({ cloudTransport: true, primarySkyFootprint: true });
  assert.doesNotMatch(wgsl, /uEyeProjectionTangents/);
  assert.match(
    wgsl,
    /fn cloudPrimaryStratifyUvFromRay\(rd: vec3f\) -> vec2f \{[\s\S]*let fovScale = max\(tan\(radians\(uFov\(\)\) \* 0\.5\), 1\.0e-6\)/,
  );
  const { ray, manifest } = await loadRayTransport('direct');
  const graph = manifest.buildDirectTransportWGSL(ray, {
    maxSpheres: 32,
    worldGeometry: true,
    primaryWater: false,
    globalRelief: true,
  });
  assert.doesNotMatch(graph.files['direct-prepare.wgsl'], /uEyeProjectionTangents/);
  assert.match(graph.files['direct-prepare.wgsl'], /cloudPrimaryStratifyUvFromRay\(rd\)/);
});

test('primary sky and direct manifest wire compact coverage, not multi-tap prefilter', async () => {
  const api = loadCloudApi();
  const wgsl = api.createRayCloudsWGSL(true);
  assert.match(wgsl, /fn integratePrimarySkyClouds\(/);
  assert.match(wgsl, /fn cloudPremultipliedPixelCoverage\(/);
  assert.match(wgsl, /fn cloudPrimaryRepresentativeDirection\(/);
  assert.match(wgsl, /fn integrateCloudsAlongRay/);
  assert.doesNotMatch(wgsl, /for \(var tap = 0/);
  assert.doesNotMatch(wgsl, /CLOUD_PRIMARY_PREFILTER_MAX_EXTRA_TAPS/);
  const primaryBody = wgsl.split('fn integratePrimarySkyClouds')[1]?.split('fn integrateClouds')[0] ?? '';
  assert.equal((primaryBody.match(/cloudPrimaryShellPath\(rd, maxDist\)/g) || []).length, 1);
  assert.match(primaryBody, /cloudPrimaryPixelFilterActiveFromShell\(rd, shell\)/);

  const { ray, manifest } = await loadRayTransport('direct');
  const sky = ray.createRaySkyWGSL({ primarySkyFootprint: true });
  assert.match(sky, /integratePrimarySkyClouds\(rd, stratifyUv, -1\.0\)/);
  assert.match(sky, /fn getPrimarySkyColorAt\(rd: vec3f, baseUv: vec2f\)/);
  assert.doesNotMatch(ray.createRaySkyWGSL(), /integratePrimarySkyClouds\(rd, stratifyUv/);

  const graph = manifest.buildDirectTransportWGSL(ray, {
    maxSpheres: 32,
    worldGeometry: true,
    primaryWater: false,
    globalRelief: true,
  });
  assert.match(graph.files['direct-prepare.wgsl'], /fn rayPrimaryAngularSpread\(/);
  assert.match(graph.files['direct-prepare.wgsl'], /integratePrimarySkyClouds\(rd, stratifyUv, -1\.0\)/);
});

test('clear cloudTransport=false keeps mono DirectPrepare bytes without primary sky footprint stubs', async () => {
  const { ray, manifest } = await loadRayTransport('direct');
  const params = {
    maxSpheres: 32,
    worldGeometry: true,
    orbitalGeometry: true,
    primaryWater: false,
    lineLighting: false,
    globalRelief: true,
    cloudTransport: false,
  };
  const sha = (source) => createHash('sha256').update(source).digest('hex');
  const prepare = manifest.buildDirectTransportWGSL(ray, params).files['direct-prepare.wgsl'];
  assert.equal(prepare.length, 71993);
  assert.equal(
    sha(prepare),
    '81ab346be1a2fe195fd50278ece55d2a20a82731d10acae2b461aef94d5cb5d8',
  );
  assert.doesNotMatch(prepare, /integratePrimarySkyClouds|cloudPrimaryStratifyUvFromRay/);
  assert.doesNotMatch(prepare, /uEyeProjectionTangents/);
  const withTransport = manifest.buildDirectTransportWGSL(ray, { ...params, cloudTransport: true });
  assert.match(withTransport.files['direct-prepare.wgsl'], /integratePrimarySkyClouds\(/);
  assert.match(withTransport.files['direct-prepare.wgsl'], /cloudPrimaryStratifyUvFromRay\(rd\)/);
});
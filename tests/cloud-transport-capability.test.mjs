import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const { ray, manifest } = await loadRayTransport('direct');
const params = {
  maxSpheres: 32,
  worldGeometry: true,
  primaryWater: false,
  lineLighting: false,
  globalRelief: true,
};

test('cloud capability defaults to the exact full source, and rejects ambiguous nonbooleans', () => {
  assert.equal(ray.createRayCloudsWGSL(), ray.createRayCloudsWGSL(true));
  for (const value of [0, 1, 'false', null, {}])
    assert.throws(() => ray.createRayCloudsWGSL(value), /boolean/);
  assert.equal(
    ray.createRayCloudsWGSL(true),
    ray.createRayCloudsWGSL({ cloudTransport: true, primarySkyFootprint: true }),
  );
  assert.equal(
    ray.createRayCloudsWGSL(false),
    ray.createRayCloudsWGSL({ cloudTransport: false, primarySkyFootprint: true }),
  );
  for (const value of [
    {},
    { cloudTransport: true },
    { primarySkyFootprint: false },
    { cloudTransport: 1, primarySkyFootprint: true },
    { cloudTransport: true, primarySkyFootprint: null },
    { cloudTransport: 'true', primarySkyFootprint: true },
  ]) assert.throws(() => ray.createRayCloudsWGSL(value), /boolean/);
  const clear = ray.createRayCloudsWGSL(false);
  assert.doesNotMatch(clear, /cloudFbm|cloudNoise|intersectGravityBody|opticalDepthToSun/);
  assert.match(clear, /fn cloudDensityAt[^\n]+return 0\.0/);
  assert.match(clear, /fn cloudOpticalDepth[^\n]+return 0\.0/);
  assert.match(clear, /fn integrateClouds[^\n]+return vec4f\(0\.0\)/);
});

test('manifest passes both cloud option fields through createRayCloudsWGSL wiring', () => {
  const direct = manifest.buildDirectTransportWGSL(ray, params);
  const atmosphere = manifest.buildRayPassWGSL(ray, 'atmosphere', params);
  assert.match(direct.files['direct-prepare.wgsl'], /integratePrimarySkyClouds\(/);
  assert.match(direct.files['direct-prepare.wgsl'], /fn cloudFbm/);
  assert.doesNotMatch(atmosphere, /integratePrimarySkyClouds\(/);
  assert.match(atmosphere, /fn cloudFbm/);
});

test('explicit clear capability removes cloud dependency graphs without removing atmospheric terrain', () => {
  const full = manifest.buildDirectTransportWGSL(ray, params);
  const explicit = manifest.buildDirectTransportWGSL(ray, { ...params, cloudTransport: true });
  const clear = manifest.buildDirectTransportWGSL(ray, { ...params, cloudTransport: false });
  assert.deepEqual(full.files, explicit.files);
  assert.deepEqual(
    full.manifest,
    clear.manifest,
    'same stage order, dispatch, resource and continuation ABI',
  );
  for (const source of [
    clear.files['direct-prepare.wgsl'],
    manifest.buildRayPassWGSL(ray, 'atmosphere', { ...params, cloudTransport: false }),
  ]) {
    assert.doesNotMatch(source, /fn cloudFbm|fn cloudNoise|fn cloudHash/);
    assert.match(source, /fn integrateAtmosphereSegment/);
    assert.match(source, /fn intersectGlobalReliefDistance/);
    assert.doesNotMatch(
      source,
      /transportSamples/,
      'no frame ABI change from rejected loop candidate',
    );
  }
  assert.match(full.files['direct-prepare.wgsl'], /fn cloudFbm/);
});

test('RHI forwards cloud capability to every shader family and rejects enabled clouds before frame mutation', () => {
  const host = readFileSync(new URL('../rhi/webgpu.js', import.meta.url), 'utf8');
  const pipelines = readFileSync(
    new URL('../rhi/webgpu-pro-pipelines.js', import.meta.url),
    'utf8',
  );
  assert.match(host, /cloudTransport = true/);
  assert.match(host, /typeof cloudTransport !== 'boolean'/);
  assert.match(pipelines, /typeof cloudTransport !== 'boolean'/);
  assert.match(host, /createWebGPUProRenderPipelines\(device, \{[\s\S]*?cloudTransport,/);
  assert.match(pipelines, /transports\[id\]\.build\(ray, \{[^\n]+cloudTransport: bank.cloudTransport, proPrimarySkyMiss, reliefDirectionalBounds,\s*solarParentDirectionalBounds: solarParentDirectionalBounds && bank\.cloudTransport === false,\s*reliefSourceCapability: bank.reliefSourceCapability,\s*globalSupportStep: globalSupportStep && pointSampleFusion && bank\.reliefSourceCapability === 'single-point-v3'\s*&& primaryWater === false && bank.cloudTransport === false,\s*pointSampleFusion: pointSampleFusion && bank.reliefSourceCapability === 'single-point-v3'\s*&& primaryWater === false && bank.cloudTransport === false \}\)/);
  assert.match(pipelines, /buildRayPassWGSL\(ray, effectivePass, \{[\s\S]*?cloudTransport: bank.cloudTransport,/);
  const start = host.indexOf('if (!cloudTransport && !lazyCloudTransport && nextFrame.cloudLayer?.enabled)');
  const end = host.indexOf('if (!primaryTransmission', start);
  assert.ok(start > 0 && end > start && end < host.indexOf('frame = nextFrame;', end));
  const guard = new Function('nextFrame', 'cloudTransport', 'lazyCloudTransport = false', 'orbitalGeometry = true', host.slice(start, end));
  guard({}, false);
  guard({ cloudLayer: { enabled: false } }, false);
  guard({ cloudLayer: { enabled: true } }, true);
  assert.throws(() => guard({ cloudLayer: { enabled: true } }, false), /requires cloud transport/);
  guard({ cloudLayer: { enabled: true } }, false, true);
});

const validator = process.env.AIR_WGSL_VALIDATOR;
test(
  'clear-cloud source validates through actual native Naga across all affected stages',
  { skip: !validator },
  () => {
    assert.ok(existsSync(validator));
    let checked = 0;
    const graphs = [
      manifest.buildDirectTransportWGSL(ray, { ...params, cloudTransport: false }),
      manifest.buildGlassTransportWGSL(ray, { ...params, cloudTransport: false }),
      manifest.buildSpecularTransportWGSL(ray, { ...params, cloudTransport: false }),
      manifest.buildGlossyTransportWGSL(ray, { ...params, cloudTransport: false }),
    ];
    for (const source of [
      manifest.buildRayPassWGSL(ray, 'atmosphere', { ...params, cloudTransport: false }),
      ...graphs.flatMap((graph) => Object.values(graph.files)),
    ]) {
      const result = spawnSync(validator, [], {
        input: source,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 30000,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr + result.stdout);
      checked++;
    }
    assert.ok(checked >= 20);
    const invalid = spawnSync(validator, [], {
      input: 'fn broken( {',
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000,
    });
    assert.notEqual(invalid.status, 0, 'validator must reject malformed source');
  },
);

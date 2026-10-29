import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadOpticalDepthTransport as loadRayTransport } from './helpers/optical-depth-transport.mjs';
import { EARTH_AIR, horizonCosine } from '../tools/candidates/atmosphere-optical-depth-lut.mjs';
import { loadRayTransport as loadOrdinaryTransport } from './helpers/ray-transport.mjs';

const context = { window: {} };
vm.runInNewContext(
  readFileSync(new URL('../tools/candidates/atmosphere-optical-depth-wgsl.js', import.meta.url), 'utf8'),
  context,
);
const factories = context.window.EngineShaderChunks.webgpuRay;
const modelSource = factories.createAtmosphereOpticalDepthModelWGSL();
const producerSource = factories.createAtmosphereOpticalDepthProducerWGSL();

test('rejected candidate is not discovered by ordinary shader loading', async () => {
  const { ray, source } = await loadOrdinaryTransport('direct');
  assert.equal(ray.createAtmosphereOpticalDepthProducerWGSL, undefined);
  assert.equal(ray.createAtmosphereOpticalDepthConsumerWGSL, undefined);
  assert.doesNotMatch(source, /\bOdLutModel\b|\bodLutTexture\b/);
});

test('optical-depth LUT factories register without changing default shader emission', async () => {
  const { ray, manifest } = await loadRayTransport('direct');
  assert.equal(typeof ray.createAtmosphereOpticalDepthModelWGSL, 'function');
  assert.equal(typeof ray.createAtmosphereOpticalDepthProducerWGSL, 'function');
  const options = { maxSpheres: 1, worldGeometry: true, primaryWater: false, cloudTransport: false };
  const before = manifest.buildRayPassWGSL(ray, 'direct', options);
  const sky = ray.createRaySkyWGSL();
  ray.createAtmosphereOpticalDepthModelWGSL();
  ray.createAtmosphereOpticalDepthProducerWGSL();
  assert.equal(ray.createRaySkyWGSL(), sky);
  assert.equal(manifest.buildRayPassWGSL(ray, 'direct', options), before);
  assert.doesNotMatch(before, /\bOdLutModel\b|\bodLutMain\b|\bodLutOutput\b/);
});

test('model source exposes OdLutModel and shared scalar optical-depth helpers', () => {
  assert.match(modelSource, /struct OdLutModel \{\s*params: vec4f,/);
  for (const name of ['odLutHorizon', 'odLutDepth', 'odLutCoordinate', 'odLutQueryFromUv']) {
    assert.match(modelSource, new RegExp(`fn ${name}\\(`));
  }
  assert.match(modelSource, /clamp\(i32\(model\.params\.w\), 1, 256\)/);
  assert.match(modelSource, /\(f32\(i\) \+ 0\.5\) \* step/);
  assert.match(modelSource, /c \/ \(root \+ b\)/);
  assert.match(modelSource, /h \* \(2\.0 \* radius \+ h\) \+ s \* \(2\.0 \* r \* mu \+ s\)/);
  assert.doesNotMatch(modelSource, /transmittance|SkyFrame|uCamPos|Frame\b|terrain|texture_2d|rgba16float/);
});

test('producer is standalone r32float compute with model included and grid UV = gid\/(dims-1)', () => {
  assert.ok(producerSource.startsWith(modelSource) || producerSource.includes(modelSource.trim()));
  assert.match(producerSource, /@group\(0\) @binding\(0\) var<uniform> odLutModel: OdLutModel;/);
  assert.match(producerSource, /@group\(0\) @binding\(1\) var odLutOutput: texture_storage_2d<r32float, write>;/);
  assert.match(producerSource, /@compute @workgroup_size\(8, 8\)\s*\nfn odLutMain/);
  assert.match(producerSource, /dims\.x < 2u \|\| dims\.y < 2u/);
  assert.match(producerSource, /gid\.x >= dims\.x \|\| gid\.y >= dims\.y/);
  assert.match(producerSource, /f32\(gid\.x\) \/ f32\(dims\.x - 1u\)/);
  assert.match(producerSource, /textureStore\(odLutOutput, vec2i\(gid\.xy\), vec4f\(depth/);
  assert.doesNotMatch(producerSource, /\bSkyFrame\b|uCamPos|uBodyCenter|Frame\b|terrain|@group\(2\)|rgba16float|sampler/);
});

test('sqrt height and horizon-relative cosine mapping endpoints match the CPU contract', () => {
  const fromUv = (u, v) => {
    const h = EARTH_AIR.thickness * v * v;
    const horizon = horizonCosine(EARTH_AIR.radius, h);
    return { h, mu: horizon + (1 - horizon) * u * u, horizon };
  };
  const toUv = (h, mu) => {
    const horizon = horizonCosine(EARTH_AIR.radius, h);
    return {
      u: Math.sqrt(Math.max(0, (mu - horizon) / (1 - horizon))),
      v: Math.sqrt(h / EARTH_AIR.thickness),
      horizon,
      valid: Number.isFinite(h) && h >= 0 && h <= EARTH_AIR.thickness
        && Number.isFinite(mu) && mu >= -1 && mu <= 1 && mu >= horizon,
    };
  };

  const groundZenith = fromUv(1, 0);
  assert.equal(groundZenith.h, 0);
  assert.ok(Math.abs(groundZenith.mu - 1) < 1e-12);
  const groundHorizon = fromUv(0, 0);
  assert.equal(groundHorizon.h, 0);
  assert.ok(Math.abs(groundHorizon.mu - horizonCosine(EARTH_AIR.radius, 0)) < 1e-12);

  const top = fromUv(1, 1);
  assert.equal(top.h, EARTH_AIR.thickness);
  assert.ok(Math.abs(top.mu - 1) < 1e-12);

  const mid = toUv(EARTH_AIR.thickness * 0.25, 0.5);
  assert.ok(mid.valid);
  const roundTrip = fromUv(mid.u, mid.v);
  assert.ok(Math.abs(roundTrip.h - EARTH_AIR.thickness * 0.25) < 1e-9);
  assert.ok(Math.abs(roundTrip.mu - 0.5) < 1e-9);

  for (const altitude of [0, 0.01, 100, 10000, 100000]) {
    const horizon = horizonCosine(EARTH_AIR.radius, altitude);
    assert.equal(toUv(altitude, horizon - 1e-8).valid, false);
    assert.equal(toUv(altitude, horizon).valid, true);
    assert.equal(toUv(altitude, 1).valid, true);
  }
  assert.equal(toUv(-1, 1).valid, false);
  assert.equal(toUv(EARTH_AIR.thickness + 1, 1).valid, false);
  assert.equal(toUv(NaN, 1).valid, false);

  assert.match(modelSource, /thickness \* uv\.y \* uv\.y/);
  assert.match(modelSource, /horizon \+ \(1\.0 - horizon\) \* uv\.x \* uv\.x/);
  assert.match(modelSource, /sqrt\(max\(\(mu - horizon\) \/ span, 0\.0\)\)/);
  assert.match(modelSource, /mu >= horizon/);
});

test('optional Naga validation of standalone optical-depth producer via stdin', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, () => {
  const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
    input: producerSource, encoding: 'utf8', timeout: 30000,
  });
  assert.equal(result.status, 0, result.error || result.stderr || result.stdout);
});

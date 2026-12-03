import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const { ray, manifest, builder, window } = await loadRayTransport('direct');
const fn = (source, name) => builder.functionRange(source, name).text;

const clearEarth = {
  maxSpheres: 32,
  worldGeometry: true,
  primaryWater: false,
  lineLighting: false,
  globalRelief: true,
  cloudTransport: false,
};

const deferredRelief = { ...clearEarth, primarySkyDeferred: true };
const deferredNoRelief = { ...deferredRelief, globalRelief: false };
const inlineSkyMiss = { ...clearEarth, proPrimarySkyMiss: true };

/** Manual GPU fixture gates; Node tests pin source shape only. */
const OBSERVED_UNCONTROLLED_COMPILE_MS = Object.freeze({
  deferredAtmospherePipelineAsync: 45_000,
  splitSkyMissPipelineAsync: 30_000,
  surfaceEffectsClosurePipelineAsync: 25_840,
  directPrepareDeferredNoSkyTotal: 38,
});

function prunedAtmosphere(params) {
  return manifest.buildRayPassWGSL(ray, 'atmosphere', params);
}

function compactDirect(params) {
  return manifest.buildDirectTransportWGSL(ray, params).files['direct-prepare.wgsl'];
}

test('observed compile gates are diagnostic-only and never asserted as CI proof', () => {
  assert.ok(OBSERVED_UNCONTROLLED_COMPILE_MS.deferredAtmospherePipelineAsync > 1_000);
  assert.ok(OBSERVED_UNCONTROLLED_COMPILE_MS.directPrepareDeferredNoSkyTotal < 500);
});

test('deferred direct prepare drops inline primary sky; atmosphere owns terminal sky', () => {
  const direct = compactDirect(deferredRelief);
  const atmos = prunedAtmosphere(deferredRelief);
  assert.match(direct, /if \(hit\.t < 0\.0\) \{ color = vec3f\(0\.0\);/);
  assert.doesNotMatch(direct, /getPrimarySkyColor|getPrimarySkyColorFromProMiss/);
  assert.match(fn(atmos, 'atmosphereMain'), /quantizeToF16\(getPrimarySkyColor\(rd\)\)/);
  assert.match(fn(atmos, 'atmosphereMain'), /applyProEffectsAtmos/);
  assert.doesNotMatch(direct, /fn (?:opticalDepthToSun|integrateAtmosphereSegment|getSkyColorInternal)\(/);
});

test('inline Pro primary-sky MISS and deferred atmosphere both retain terrain-aware solar query closures', () => {
  const missDirect = compactDirect(inlineSkyMiss);
  const deferredAtmos = prunedAtmosphere(deferredRelief);
  const missHelper = fn(missDirect, 'getPrimarySkyColorFromProMiss');
  const skyInternal = fn(ray.createRaySkyWGSL({ proPrimarySkyMiss: true, primarySkyFootprint: true }),
    'getSkyColorInternal');
  for (const [label, source] of [['inline-miss', missHelper], ['sky-internal', skyInternal]]) {
    assert.match(source, /integrateAtmosphereSegment\(rd, bodyBlockRay, false\)/, label);
    assert.match(source, /opticalDepthToSun\(/, label);
    assert.match(source, /intersectGravityBody\(/, label);
  }
  assert.match(deferredAtmos, /fn opticalDepthToSun/);
  assert.match(deferredAtmos, /integrateAtmosphereSegment\(rd, bodyBlockRay, false\)/);
  assert.match(missDirect, /fn opticalDepthToSun/);
  const effects = fn(deferredAtmos, 'applyProEffectsAtmos');
  assert.match(effects, /integrateAtmosphereToResolvedSurface/);
  assert.match(effects, /let lum =/);
});

test('globalRelief false diagnostic keeps deferred admission and layouts while dropping relief marcher only', () => {
  const relief = prunedAtmosphere(deferredRelief);
  const noRelief = prunedAtmosphere(deferredNoRelief);
  assert.match(relief, /fn intersectGlobalReliefDistance/);
  assert.doesNotMatch(noRelief, /fn intersectGlobalReliefDistance/);
  for (const source of [relief, noRelief]) {
    assert.match(source, /fn opticalDepthToSun/);
    assert.match(source, /fn integrateAtmosphereSegment/);
    assert.match(fn(source, 'getSkyColorInternal'), /intersectGravityBody\(/);
  }
  assert.ok(noRelief.length < relief.length, 'relief-off module must shrink versus matched deferred');
  const directOff = compactDirect(deferredNoRelief);
  assert.doesNotMatch(directOff, /fn intersectGlobalReliefDistance/);
  assert.match(directOff, /if \(hit\.t < 0\.0\) \{ color = vec3f\(0\.0\);/);
  assert.ok(compactDirect(deferredRelief).length >= directOff.length);
});

test('feasible producer/consumer split reuses cooperative query slots without activating cooperative atmosphere', () => {
  const cooperative = readFileSync(new URL('../shaders/webgpu/ray-atmosphere-cooperative.js', import.meta.url), 'utf8');
  assert.match(cooperative, /let bodyBlockRay = skyQueries\.x;/);
  assert.match(cooperative, /let sunViewOd = skyQueries\.y;/);
  assert.match(cooperative, /getPrimarySkyColorResolved\(rd, atmosphereLayer, skyQueries\)/);
  assert.throws(() => manifest.buildRayPassWGSL(ray, 'direct', {
    ...inlineSkyMiss, cooperativeAtmosphere: true,
  }), /scalar primary ownership/);
  assert.doesNotMatch(prunedAtmosphere(deferredRelief), /atmosphereCooperativeMain/);
  const sky = fn(prunedAtmosphere(deferredRelief), 'getSkyColorInternal');
  assert.equal(sky.split('intersectGravityBody(').length, 2);
  assert.match(sky, /let sunViewOd = opticalDepthToSun\(uCamPos\(\) \+ localUp \* SURFACE_RAY_BIAS/);
  assert.match(sky, /integrateAtmosphereSegment\(rd, bodyBlockRay, false\)/);
});

test('stage-clear-clouds-qa emits relief-off deferred fixture with unchanged contracts', () => {
  const stage = spawnSync(process.execPath, ['tools/stage-clear-clouds-qa.mjs'], {
    encoding: 'utf8', cwd: repoRoot,
  });
  assert.equal(stage.status, 0, stage.stderr || stage.stdout);
  const staged = JSON.parse(stage.stdout);
  assert.equal(staged.staged, true);
  assert.ok(staged.profiles.includes('primary-sky-deferred-no-relief'));
  assert.ok(staged.bytes.deferredAtmosphereNoRelief < staged.bytes.deferredAtmosphere);
  assert.notEqual(staged.sha256.deferredDirect, staged.sha256.clearDirect);
  const html = readFileSync(new URL('./production-compile-gpu.html', import.meta.url), 'utf8');
  assert.match(html, /primary-sky-deferred-no-relief/);
});

test('pruned atmosphere modules validate through Naga when validator is configured', {
  skip: !process.env.AIR_WGSL_VALIDATOR,
}, () => {
  for (const [name, params] of [['relief', deferredRelief], ['no-relief', deferredNoRelief]]) {
    const selected = window.EngineWgslModuleSelector.selectStageModuleSource(prunedAtmosphere(params), 'atmosphereMain');
    const digest = createHash('sha256').update(selected).digest('hex');
    const result = spawnSync(process.env.AIR_WGSL_VALIDATOR, [], {
      input: selected, encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
    });
    assert.equal(result.status, 0, `${name} ${digest}: ${result.error || result.stderr}`);
  }
});

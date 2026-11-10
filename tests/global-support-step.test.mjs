import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { useSolarGlobalSupportStep } from '../tools/candidates/solar-global-support-step.mjs';
import { registerGlobalSupportStep, useGlobalSupportStep } from '../shaders/webgpu/global-support-step.mjs';

const h = await loadRayTransport('specular');
const range = h.builder.functionRange;
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const params = {
  maxSpheres: 32, worldGeometry: true, globalRelief: true, orbitalGeometry: false,
  primaryWater: false, cloudTransport: false, lineLighting: false,
  pointDiffuseSky: false, physicalIndirect: false, proPrimarySkyMiss: true,
  cooperativeAtmosphere: false, reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, pointSampleFusion: true,
  reliefSourceCapability: 'single-point-v3',
};
function graph(options) {
  return {
    primary: h.manifest.buildRayPassWGSL(ray, 'trace', options),
    ...h.manifest.buildDirectTransportWGSL(ray, options).files,
    ...h.manifest.buildSpecularTransportWGSL(ray, options).files,
    atmosphere: h.manifest.buildRayPassWGSL(ray, 'atmosphere', options),
  };
}
const baseline = graph(params);
const enabled = graph({ ...params, globalSupportStep: true });
const hasRoot = source => source.includes('fn intersectGlobalReliefDistance(');
const validator = process.env.AIR_WGSL_VALIDATOR ?? fileURLToPath(new URL('../native/target/debug/wgsl-validate.exe', import.meta.url));

test('shared helper body is exactly the qualified tools helper', () => {
  assert.equal(useGlobalSupportStep.toString(),
    useSolarGlobalSupportStep.toString().replace('useSolarGlobalSupportStep', 'useGlobalSupportStep'));
});

test('default and explicit false preserve every original module byte', () => {
  assert.deepEqual(graph(params), baseline);
  assert.deepEqual(graph({ ...params, globalSupportStep: false }), baseline);
});

test('explicit opt-in equals the exact original transform on every final root module', () => {
  let changed = 0;
  for (const [name, source] of Object.entries(baseline)) {
    assert.equal(enabled[name], hasRoot(source) ? useSolarGlobalSupportStep(source, range) : source, name);
    assert.equal((enabled[name].match(/var globalSupportReach =/g) ?? []).length,
      hasRoot(source) ? 1 : 0, name);
    if (hasRoot(source)) changed++;
  }
  assert.ok(changed >= 5, 'primary, Direct, Expand, Solar and atmosphere roots');
  for (const name of ['primary', 'atmosphere']) assert.ok(hasRoot(baseline[name]), name);
  for (const family of ['direct-', 'specular-']) {
    assert.ok(Object.entries(baseline).some(([name, source]) => name.startsWith(family) && hasRoot(source)));
  }
});

test('unsupported graph and nonboolean opt-ins reject; rootless output is unchanged', () => {
  for (const override of [
    { pointSampleFusion: false }, { reliefSourceCapability: 'full' },
    { reliefSourceCapability: 'overview-v1' }, { primaryWater: true },
    { cloudTransport: true }, { globalRelief: false }, { worldGeometry: false },
    { globalSupportStep: 'true' }, { globalSupportStep: 1 },
  ]) {
    assert.throws(() => h.manifest.buildRayPassWGSL(ray, 'trace',
      { ...params, globalSupportStep: true, ...override }));
  }
  assert.equal(h.manifest.buildRayPassWGSL(ray, 'output', { ...params, globalSupportStep: true }),
    h.manifest.buildRayPassWGSL(ray, 'output', params));
  assert.throws(() => useGlobalSupportStep(baseline.primary.replace(
    '// pointSampleFusion:v3-single-invocation\n', ''), range), /Fresh fused/);
  assert.throws(() => useGlobalSupportStep(enabled.primary, range), /Fresh fused/);
  assert.throws(() => useGlobalSupportStep(baseline.primary.replace(
    'let stepT = min(abs(f) / rate * factor, trace.z / rdLen);', 'let stepT = 1.0;'), range), /Canonical/);
});

test('unpruned final graphs still apply the original helper exactly once', () => {
  const options = { ...params, pruneStageFunctions: false };
  const original = graph(options);
  const candidate = graph({ ...options, globalSupportStep: true });
  for (const [name, source] of Object.entries(original)) {
    assert.equal(candidate[name], hasRoot(source) ? useSolarGlobalSupportStep(source, range) : source, name);
  }
});

test('registration is frozen, rejects duplicates and missing policy fails closed only on opt-in', () => {
  assert.ok(Object.isFrozen(h.window.EngineGlobalSupportStep));
  assert.throws(() => registerGlobalSupportStep(h.window), /already registered/);
  assert.throws(() => registerGlobalSupportStep(null), TypeError);
  const policy = h.window.EngineGlobalSupportStep;
  delete h.window.EngineGlobalSupportStep;
  try {
    assert.equal(h.manifest.buildRayPassWGSL(ray, 'trace', params), baseline.primary);
    assert.throws(() => h.manifest.buildRayPassWGSL(ray, 'trace',
      { ...params, globalSupportStep: true }), /policy missing/);
  } finally {
    h.window.EngineGlobalSupportStep = policy;
  }
});

for (const [name, source] of Object.entries(enabled)) {
  test(`actual ${name} passes Naga, not GPU or visual acceptance`, { skip: !existsSync(validator) }, () => {
    const checked = spawnSync(validator, [], {
      input: source, encoding: 'utf8', windowsHide: true, timeout: 30000,
    });
    assert.ifError(checked.error);
    assert.equal(checked.status, 0, checked.stderr);
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { useGlobalPositiveFieldInterval } from '../tools/candidates/global-positive-field-interval.mjs';
import {
  applyPositiveExteriorSupportStep,
  registerGlobalSupportStep,
} from '../shaders/webgpu/global-support-step.mjs';
import { registerGlobalPositiveFieldInterval } from '../shaders/webgpu/global-positive-field-interval.mjs';

const h = await loadRayTransport('specular');
const range = h.builder.functionRange;
const ray = h.manifest.createRuntimeRaySourceProvider(h.ray);
const params = {
  maxSpheres: 32, worldGeometry: true, globalRelief: true, orbitalGeometry: false,
  primaryWater: false, cloudTransport: false, lineLighting: false,
  pointDiffuseSky: false, physicalIndirect: false, proPrimarySkyMiss: true,
  cooperativeAtmosphere: false, reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true, pointSampleFusion: false,
  reliefSourceCapability: 'single-point-v3',
};
function graph(options) {
  return {
    primary: h.manifest.buildRayPassWGSL(ray, 'trace', options),
    ...h.manifest.buildDirectTransportWGSL(ray, options).files,
    atmosphere: h.manifest.buildRayPassWGSL(ray, 'atmosphere', options),
  };
}
const baseline = graph(params);
const enabled = graph({ ...params, globalPositiveFieldInterval: true });
const hasRoot = source => source.includes('fn intersectGlobalReliefDistance(');

const scope = { window: {} };
vm.runInNewContext(readFileSync(new URL('../shaders/webgpu/global-relief.js', import.meta.url), 'utf8'), scope);
const wgsl = scope.window.EngineShaderChunks.webgpuRay.createGlobalReliefWGSL();
const start = wgsl.indexOf('fn intersectGlobalReliefDistance('), open = wgsl.indexOf('{', start);
let depth = 1, end = open + 1;
while (depth && end < wgsl.length) {
  if (wgsl[end] === '{') depth++;
  if (wgsl[end] === '}') depth--;
  end++;
}
const body = wgsl.slice(open, end);

function trace(field, { L = 1, maxT = 10, relaxed = 1.25, budget = 384, directional = false, support = false } = {}) {
  let calls = 0;
  let source = body;
  if (support) {
    source = source.replace(
      '    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);\n'
      + '    let stepT = min(abs(f) / rate * factor, trace.z / rdLen);',
      `    var globalSupportReach = trace.z / rdLen;
    let globalSupportRate = max(rate, globalRelief[6] * rdLen);
    if (f > 0.05 && globalSupportRate >= rdLen && globalSupportRate < 1e20
      && abs(f) / globalSupportRate > globalSupportReach) {
      rate = globalSupportRate;
      globalSupportReach = 1e30;
    }
    let factor = select(GLOBAL_RELIEF_OVERRELAX, 1.0, retryConservative);
    let stepT = min(abs(f) / rate * factor, globalSupportReach);`);
  }
  const context = {
    GLOBAL_RELIEF_MAX_STEPS: budget, GLOBAL_RELIEF_OVERRELAX: relaxed,
    globalRelief: [directional ? 3 : 1, 1, 2, 2, -12000, 10000, L],
    globalReliefEnabled: () => true, uGravityBodyRadius: () => 6371000,
    intersectGravityBodyShellRange: () => ({ x: 0, y: maxT }),
    globalReliefField: t => { calls++; return field(t); },
    globalReliefTraceSample: t => { calls++; return { x: field(t), y: L, z: 1e30, w: directional ? 1 : 0 }; },
    globalReliefNormal: () => 1, vec4f: (t, normal = 0) => ({ t, normal }),
    min: Math.min, max: Math.max, abs: Math.abs, length: Math.abs,
    clamp: (x, lo, hi) => Math.min(hi, Math.max(lo, x)),
    select: (a, b, condition) => condition ? b : a,
    normalize: x => x, uCamPos: () => 1, uBodyCenter: () => 0, uCameraHeight: () => 0,
    cross: () => (6371000 - 12000) * .1, sqrt: Math.sqrt,
  };
  vm.runInNewContext(`function intersectGlobalRelief(ro, rd, minT, maxT) ${source}
    result=intersectGlobalRelief(0,1,0,${maxT});`, context);
  return { t: context.result, calls };
}

test('unfused certificate reuses the shared positive-exterior support step transform', () => {
  const direct = h.manifest.buildDirectTransportWGSL(ray, params).files['direct-prepare.wgsl'];
  assert.equal(
    useGlobalPositiveFieldInterval(direct, range),
    applyPositiveExteriorSupportStep(direct, range, 'unfused-v3'));
});

test('default and explicit false preserve every original module byte', () => {
  assert.deepEqual(graph(params), baseline);
  assert.deepEqual(graph({ ...params, globalPositiveFieldInterval: false }), baseline);
});

test('explicit opt-in matches candidate helper on Direct and atmosphere distance roots', () => {
  for (const [name, source] of Object.entries(baseline)) {
  assert.equal(enabled[name], hasRoot(source)
    ? useGlobalPositiveFieldInterval(source, range) : source, name);
  assert.equal((enabled[name].match(/var globalSupportReach =/g) ?? []).length,
    hasRoot(source) ? 1 : 0, name);
  }
  assert.ok(hasRoot(baseline.primary));
  assert.ok(hasRoot(baseline.atmosphere));
});

test('unsupported graphs reject; fused support step stays mutually exclusive', () => {
  for (const override of [
    { pointSampleFusion: true }, { reliefSourceCapability: 'full' },
    { globalSupportStep: true }, { primaryWater: true }, { cloudTransport: true },
    { globalRelief: false }, { globalPositiveFieldInterval: 'true' },
  ]) {
    assert.throws(() => h.manifest.buildRayPassWGSL(ray, 'trace',
      { ...params, globalPositiveFieldInterval: true, ...override }));
  }
  assert.throws(() => useGlobalPositiveFieldInterval(
    baseline.primary.replace('// singlePointReliefSource:v3-parent1-no-camera\n', ''), range),
    /unfused/);
});

test('positive exterior march preserves grazing miss, thin-root hit, and all-positive shell bound', () => {
  const ridge = t => t <= 3 ? 4.8 - 2 * t : -1.2 + 2 * (t - 3);
  const safe = trace(ridge, { L: 2.01, directional: true, support: true });
  assert.ok(Math.abs(safe.t - 2.4) < .05);
  assert.equal(trace(() => 1, { maxT: 1000, support: true }).t, -1);
  const root = 730000, field = t => (root - t) * .3;
  const actual = trace(field, { L: 5, maxT: 1e6, support: true });
  assert.ok(actual.t > 0 && Math.abs(actual.t - root) < 3);
});

test('full-scene interval ABBA emits Direct prepare and Atmosphere QA pairs with distance-root delta only', () => {
  const qaDir = new URL('../native/shaders/generated/qa/', import.meta.url);
  const read = name => readFileSync(new URL(name, qaDir), 'utf8');
  const pairs = [
    ['direct-prepare', 'directMain'],
    ['atmosphere', 'atmosphereMain'],
  ];
  const reliefProfile = {
    maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
    lineLighting: false, orbitalGeometry: true, reliefSourceCapability: 'overview-v1',
    cloudTransport: false, pointSampleFusion: false, cooperativeAtmosphere: false,
    reliefDirectionalBounds: true, solarParentDirectionalBounds: true, proPrimarySkyMiss: true,
  };
  const directBaseline = h.manifest.buildDirectTransportWGSL(ray, reliefProfile).files['direct-prepare.wgsl'];
  const directCandidate = h.manifest.buildDirectTransportWGSL(ray, {
    ...reliefProfile, globalPositiveFieldInterval: true,
  }).files['direct-prepare.wgsl'];
  assert.equal(read('global-positive-field-interval-direct-prepare-baseline.wgsl'), directBaseline);
  assert.equal(read('global-positive-field-interval-direct-prepare-candidate.wgsl'), directCandidate);
  for (const [label, entry] of pairs) {
    const baseline = read(`global-positive-field-interval-${label}-baseline.wgsl`);
    const candidate = read(`global-positive-field-interval-${label}-candidate.wgsl`);
    assert.notEqual(baseline, candidate, label);
    assert.ok(!baseline.includes('var globalSupportReach'), label);
    assert.ok(candidate.includes('var globalSupportReach'), label);
    assert.ok(baseline.includes(`fn ${entry}(`) || baseline.includes(`@compute fn ${entry}`), label);
    assert.ok(candidate.includes(`fn ${entry}(`) || candidate.includes(`@compute fn ${entry}`), label);
    assert.ok(baseline.includes('fn intersectGlobalReliefDistance('), label);
    assert.ok(candidate.includes('fn intersectGlobalReliefDistance('), label);
  }
});

test('opt-in Vulkan A/B reuses ETOPO readback harness and QA-only env gate', () => {
  const relief = readFileSync(new URL('../native/src/gfx/orbit_relief_gpu_tests.rs', import.meta.url), 'utf8');
  const build = readFileSync(new URL('../native/build.rs', import.meta.url), 'utf8');
  assert.match(relief, /fn native_global_positive_field_interval_ab_gpu/);
  assert.match(relief, /AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_GPU/);
  assert.match(relief, /global-positive-field-interval-baseline\.wgsl/);
  assert.match(relief, /global-positive-field-interval-candidate\.wgsl/);
  assert.match(relief, /load_default_relief/);
  assert.match(relief, /publish_frame_boundary/);
  assert.match(relief, /global_relief_enabled/);
  assert.match(relief, /relief_witnesses >= 1/);
  assert.match(relief, /OffPlanetGrazing/);
  assert.match(relief, /NorthPoleClearInterval/);
  assert.match(relief, /EquatorClearInterval/);
  assert.match(relief, /NearDemEquator/);
  assert.match(relief, /not FPS/);
  assert.match(build, /validate_positive_field_interval_qa_wgsl/);
  const assemble = readFileSync(new URL('../native/tools/assemble-shaders.mjs', import.meta.url), 'utf8');
  assert.match(assemble, /reliefSourceCapability: 'overview-v1'/);
  assert.match(assemble, /intervalShaderQaParams/);
  assert.match(assemble, /global-positive-field-interval-\$\{label\}-candidate/);
});

test('opt-in full-scene interval shader ABBA reuses Earth harness with Direct and Atmosphere substitution', () => {
  const fixed = readFileSync(new URL('../native/src/gfx/orbit_fixed_frame_gpu_tests.rs', import.meta.url), 'utf8');
  assert.match(fixed, /fn native_global_positive_field_interval_full_scene_ab_gpu/);
  assert.match(fixed, /AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_FULL_SCENE_AB/);
  assert.match(fixed, /new_for_interval_shader_qa/);
  assert.match(fixed, /global-positive-field-interval-direct-prepare-baseline/);
  assert.match(fixed, /global-positive-field-interval-atmosphere-candidate/);
  assert.match(fixed, /earth_overview_interval_shader_timed_cohort/);
  assert.match(fixed, /order=ABBA/);
  assert.match(fixed, /primaryEqual=true/);
  assert.match(fixed, /horizonBaseTop/);
  assert.match(fixed, /not FPS/);
  const transport = readFileSync(new URL('../native/src/gfx/pro_transport.rs', import.meta.url), 'utf8');
  assert.match(transport, /new_for_qa_direct_prepare_wgsl/);
  const image = readFileSync(new URL('../native/src/gfx/pro_image_pass.rs', import.meta.url), 'utf8');
  assert.match(image, /new_for_qa_atmosphere_wgsl/);
});

test('overview-v1 unfused trace admits the same positive interval transform', () => {
  const overviewParams = { ...params, reliefSourceCapability: 'overview-v1' };
  const baseline = graph(overviewParams);
  const enabled = graph({ ...overviewParams, globalPositiveFieldInterval: true });
  assert.ok(hasRoot(baseline.primary));
  assert.equal(
    enabled.primary,
    applyPositiveExteriorSupportStep(baseline.primary, range, 'unfused-v3'));
});

test('registration is frozen and policy missing fails closed on opt-in only', () => {
  assert.ok(Object.isFrozen(h.window.EngineGlobalPositiveFieldInterval));
  const supportHost = { window: {} };
  registerGlobalSupportStep(supportHost.window);
  registerGlobalPositiveFieldInterval(supportHost.window);
  assert.throws(() => registerGlobalPositiveFieldInterval(supportHost.window), /already registered/);
  const policy = h.window.EngineGlobalPositiveFieldInterval;
  delete h.window.EngineGlobalPositiveFieldInterval;
  try {
    assert.equal(h.manifest.buildRayPassWGSL(ray, 'trace', params), baseline.primary);
    assert.throws(() => h.manifest.buildRayPassWGSL(ray, 'trace',
      { ...params, globalPositiveFieldInterval: true }), /policy missing/);
  } finally {
    h.window.EngineGlobalPositiveFieldInterval = policy;
  }
});
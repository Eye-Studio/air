import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { decodeGlobalRelief } from '../engine/terrain/global-relief.mjs';
import { loadRayTransport } from './helpers/ray-transport.mjs';
import { useGlobalPositiveFieldInterval } from '../tools/candidates/global-positive-field-interval.mjs';
import {
  applyPositiveExteriorSupportStep,
  registerGlobalSupportStep,
} from '../shaders/webgpu/global-support-step.mjs';
import { registerGlobalPositiveFieldInterval } from '../shaders/webgpu/global-positive-field-interval.mjs';

const BODY_RADIUS_M = 6_371_000;
const INTERVAL_ROOT_EPS_M = 1e-3;
/** Frozen ETOPO overview-v1 low-sun witness (Himalaya foothills → ridge); not runtime config. */
const ETOPO_LOW_SUN_WITNESS = Object.freeze({
  receiverLat: 27.5,
  receiverLon: 86.3,
  sunTargetLat: 27.51,
  sunTargetLon: 86.8,
  sunTargetHeightM: 4000,
  surfaceBiasM: 25,
  sunRayBiasM: 2,
  minMarchM: 15,
  marchStepM: 80,
  maxMarchM: 60_000,
  reliefSurfaceTolM: 1,
});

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

const vec = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, s) => a.map(v => v * s),
  len: a => Math.hypot(a[0], a[1], a[2]),
  normalize: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return a.map(v => v / l); },
};

function unitFromLatLon(lat, lon) {
  const la = lat * Math.PI / 180;
  const lo = lon * Math.PI / 180;
  return [Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo)];
}

function posFromGeodetic(lat, lon, heightM) {
  return unitFromLatLon(lat, lon).map(v => v * (BODY_RADIUS_M + heightM));
}

function latLonFromUnit(u) {
  const lat = Math.asin(Math.max(-1, Math.min(1, u[1]))) * 180 / Math.PI;
  const lon = Math.atan2(u[0], u[2]) * 180 / Math.PI;
  return [lat, lon];
}

function solarRayOccluded(ro, rd, relief, smoothReference) {
  const cfg = ETOPO_LOW_SUN_WITNESS;
  for (let t = cfg.minMarchM; t < cfg.maxMarchM; t += cfg.marchStepM) {
    const p = vec.add(ro, vec.scale(rd, t));
    const r = vec.len(p);
    if (smoothReference) {
      if (r < BODY_RADIUS_M) return true;
    } else {
      const u = vec.scale(p, 1 / r);
      const h = relief.sampleHeight(...latLonFromUnit(u));
      if (r < BODY_RADIUS_M + h - cfg.reliefSurfaceTolM) return true;
    }
  }
  return false;
}

function etopoLowSunShadowRays(relief) {
  const cfg = ETOPO_LOW_SUN_WITNESS;
  const surfaceHeight = relief.sampleHeight(cfg.receiverLat, cfg.receiverLon);
  const surface = posFromGeodetic(cfg.receiverLat, cfg.receiverLon, surfaceHeight);
  const up = unitFromLatLon(cfg.receiverLat, cfg.receiverLon);
  const sunDir = vec.normalize(vec.sub(
    posFromGeodetic(cfg.sunTargetLat, cfg.sunTargetLon, cfg.sunTargetHeightM),
    surface,
  ));
  const shadowRo = vec.add(vec.add(surface, vec.scale(up, cfg.surfaceBiasM)), vec.scale(sunDir, cfg.sunRayBiasM));
  return { shadowRo, sunDir, zenithDir: up, surfaceHeight };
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
  assert.match(assemble, /direct-solar-visibility/);
  assert.match(build, /direct-solar-visibility/);
  assert.match(relief, /fn native_global_positive_field_interval_low_sun_gpu/);
  assert.match(relief, /AIR_NATIVE_GLOBAL_POSITIVE_FIELD_INTERVAL_LOW_SUN_GPU/);
  assert.match(relief, /LowSunReliefBlocked/);
  assert.match(relief, /ZenithControl/);
  assert.match(relief, /LowSunSmoothClear/);
  assert.match(relief, /intersectGlobalReliefDistance via QA trace/);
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

test('QA-only low-sun relief visibility witness on overview-v1 ETOPO interval skipping', () => {
  const relief = decodeGlobalRelief(readFileSync(
    new URL('../assets/world/terrain/global/relief-10min.airdem', import.meta.url),
  ));
  const packet = relief.gpuPacket(BODY_RADIUS_M);
  assert.equal(packet[0], 1.0, 'witness requires overview-v1 embedded ETOPO packet');
  assert.ok(packet[5] - packet[4] > 500, 'ETOPO envelope must admit mountain-scale blockers');

  const { shadowRo, sunDir, zenithDir } = etopoLowSunShadowRays(relief);
  const smoothOccluded = solarRayOccluded(shadowRo, sunDir, relief, true);
  const reliefOccluded = solarRayOccluded(shadowRo, sunDir, relief, false);
  assert.equal(smoothOccluded, false, 'smooth sphere reference must stay unobstructed toward low sun');
  assert.equal(reliefOccluded, true, 'exact ETOPO relief must block the same solar visibility ray');
  assert.equal(
    solarRayOccluded(shadowRo, zenithDir, relief, false),
    false,
    'clear control: zenith solar ray must remain unobstructed on relief',
  );

  const reliefProfile = {
    maxSpheres: 32, worldGeometry: true, globalRelief: true, primaryWater: false,
    lineLighting: false, orbitalGeometry: true, reliefSourceCapability: 'overview-v1',
    cloudTransport: false, pointSampleFusion: false, cooperativeAtmosphere: false,
    reliefDirectionalBounds: true, solarParentDirectionalBounds: true, proPrimarySkyMiss: true,
  };
  const solarBase = h.manifest.buildDirectTransportWGSL(ray, reliefProfile).files['direct-solar-visibility.wgsl'];
  const solarCand = h.manifest.buildDirectTransportWGSL(ray, {
    ...reliefProfile, globalPositiveFieldInterval: true,
  }).files['direct-solar-visibility.wgsl'];
  assert.ok(solarBase.includes('fn intersectGlobalReliefDistance('));
  assert.ok(!solarBase.includes('var globalSupportReach'));
  assert.ok(solarCand.includes('var globalSupportReach'));
  assert.equal(
    solarCand,
    hasRoot(solarBase) ? useGlobalPositiveFieldInterval(solarBase, range) : solarBase,
  );
  assert.match(solarBase, /fn shadeSolarVisibility\(/);
  assert.match(solarBase, /fn directionalShadow\(/);
  const qaDir = new URL('../native/shaders/generated/qa/', import.meta.url);
  for (const arm of ['baseline', 'candidate']) {
    const qaSolar = readFileSync(new URL(
      `global-positive-field-interval-direct-solar-visibility-${arm}.wgsl`, qaDir,
    ), 'utf8');
    assert.ok(qaSolar.includes('fn shadeSolarVisibility('), arm);
    assert.ok(qaSolar.includes('fn intersectGlobalReliefDistance('), arm);
    assert.equal(arm === 'candidate', qaSolar.includes('var globalSupportReach'));
  }

  const ridge = t => (t <= 2_800 ? 120 - t * 0.03 : -40 + (t - 2_800) * 0.002);
  const march = support => trace(ridge, { L: packet[6], maxT: 12_000, support, budget: 384 });
  const baselineRoot = march(false);
  const candidateRoot = march(true);
  assert.ok(baselineRoot.t > 0 && candidateRoot.t > 0, 'interval witness requires a terrain-scale hit');
  assert.ok(
    Math.abs(baselineRoot.t - candidateRoot.t) <= INTERVAL_ROOT_EPS_M,
    `interval skipping must preserve exact relief hit (Δ=${Math.abs(baselineRoot.t - candidateRoot.t)})`,
  );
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
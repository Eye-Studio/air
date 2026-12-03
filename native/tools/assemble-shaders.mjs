/**
 * Assembles browser WGSL shader chunks into static .wgsl files for the native host.
 * Uses the same ray-pass-manifest as the web build, including tiled continuation graphs.
 *
 * Options:
 *   --out-dir <path> | --out-dir=<path>
 *     Write generated outputs under <path> (tests use a temp dir; default is
 *     native/shaders/generated). Never implied by CWD alone.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExposureMeterWGSL } from '../../shaders/webgpu/exposure-meter.mjs';
import { buildSpecularCooperativeQaPair } from '../../tools/helpers/specular-cooperative-qa.mjs';
import vm from 'node:vm';
import { registerWaterSecondaryGeometry } from '../../shaders/webgpu/water-secondary-registration.mjs';
import { registerOverviewReliefSource } from '../../shaders/webgpu/overview-relief-registration.mjs';
import { registerRegionalReliefSource } from '../../shaders/webgpu/regional-relief-registration.mjs';
import { registerSinglePointReliefSource } from '../../shaders/webgpu/single-point-relief-registration.mjs';
import { registerPointSampleFusion } from '../../shaders/webgpu/point-sample-fusion-registration.mjs';
import { registerPointPairReliefSource } from '../../shaders/webgpu/point-pair-relief-registration.mjs';
import { registerSunlessAtmosphere } from '../../shaders/webgpu/sunless-atmosphere.mjs';
import { registerGlobalSupportStep } from '../../shaders/webgpu/global-support-step.mjs';
import { registerGlobalPositiveFieldInterval } from '../../shaders/webgpu/global-positive-field-interval.mjs';
import { deriveSceneAbi, emitSceneAbiRust } from './scene-abi.mjs';
import { RIGID_PRO_SURFACE_WGSL } from '../../shaders/webgpu/rigid-pro-surface.mjs';
import { createRocketPlumeWGSL } from '../../shaders/webgpu/rocket-plume.mjs';
import { createLocalFogComposeWGSL } from '../../shaders/webgpu/local-fog-compose.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const nativeDir = join(__dirname, '..');
const root = join(nativeDir, '..');
const MAX_SPHERES = 32;
const SCENE_FORMAT = 'rgba16float';
const STAGED_SUBDIR = 'ray-staged';
const PROFILE_SUBDIR = 'ray-profiles';
const DEFAULT_PARAMS = Object.freeze({
  maxSpheres: MAX_SPHERES,
  worldGeometry: true,
  primaryWater: true,
  lineLighting: true,
});
/** Scene-capability native exports; generic staged catalog stays DEFAULT_PARAMS. */
const NATIVE_PROFILES = Object.freeze([
  Object.freeze({
    id: 'lab',
    params: Object.freeze({
      maxSpheres: MAX_SPHERES,
      worldGeometry: false,
      primaryWater: false,
      lineLighting: true,
    }),
  }),
  Object.freeze({
    id: 'world-dry',
    params: Object.freeze({
      maxSpheres: MAX_SPHERES,
      worldGeometry: true,
      primaryWater: false,
      lineLighting: false,
    }),
  }),
  Object.freeze({
    id: 'world-dry-relief',
    params: Object.freeze({
      maxSpheres: MAX_SPHERES,
      worldGeometry: true,
      primaryWater: false,
      lineLighting: false,
      globalRelief: true,
      reliefSourceCapability: 'overview-v1',
    }),
  }),
  Object.freeze({
    id: 'world-water',
    params: Object.freeze({
      maxSpheres: MAX_SPHERES,
      worldGeometry: true,
      primaryWater: true,
      lineLighting: false,
    }),
  }),
  Object.freeze({
    id: 'forest',
    params: Object.freeze({
      maxSpheres: MAX_SPHERES,
      worldGeometry: true,
      orbitalGeometry: false,
      primaryWater: false,
      lineLighting: false,
    }),
  }),
]);

function orbitalGeometryCapability(params) {
  const value = params.orbitalGeometry;
  if (value !== undefined && typeof value !== 'boolean') throw TypeError('orbitalGeometry capability must be boolean');
  return value !== false;
}

function resolveOutDir(argv) {
  let directory;
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--out-dir=')) {
      const value = arg.slice('--out-dir='.length);
      if (!value) throw new Error('--out-dir requires a path');
      if (directory) throw new Error('Output directory supplied twice');
      directory = value;
      continue;
    }
    if (arg === '--out-dir' || arg === '--output-dir') {
      const value = argv[++i];
      if (!value || value.startsWith('-')) throw new Error('--out-dir requires a path');
      if (directory) throw new Error('Output directory supplied twice');
      directory = value;
      continue;
    }
    throw new Error(`Unknown assembler option: ${arg}`);
  }
  return directory ?? join(nativeDir, 'shaders', 'generated');
}

const outDir = resolveOutDir(process.argv);
const stagedDir = join(outDir, STAGED_SUBDIR);

const ctx = { window: { EngineShaderChunks: {}, EngineRayPassManifest: null } };
ctx.window.EngineDirectionalShadowQaDigest = (text) => createHash('sha256').update(text).digest('hex');
registerWaterSecondaryGeometry(ctx.window);
registerOverviewReliefSource(ctx.window);
registerRegionalReliefSource(ctx.window);
registerSinglePointReliefSource(ctx.window);
registerPointSampleFusion(ctx.window);
registerPointPairReliefSource(ctx.window);
registerSunlessAtmosphere(ctx.window);
registerGlobalSupportStep(ctx.window);
registerGlobalPositiveFieldInterval(ctx.window);
vm.createContext(ctx);

function load(rel) {
  const code = readFileSync(join(root, rel), 'utf8');
  vm.runInContext(code, ctx, { filename: rel });
}

load('shaders/webgpu/post.js');
load('shaders/webgpu/blit.js');
load('shaders/webgpu/mipmap.js');

const rayFiles = [
  'engine/water/wave-model.js',
  'shaders/webgpu/ray-header.js',
  'shaders/webgpu/ray-motion.js',
  'shaders/webgpu/ray-intersections.js',
  'shaders/webgpu/global-relief.js',
  'shaders/webgpu/ray-liquid.js',
  'shaders/webgpu/ray-liquid-sparse.js',
  'shaders/webgpu/ray-character.js',
  'shaders/webgpu/ray-stars.js',
  'shaders/webgpu/ray-atmosphere.js',
  'shaders/webgpu/ray-clouds.js',
  'shaders/webgpu/ray-sky.js',
  'shaders/webgpu/ray-line-lights.js',
  'shaders/webgpu/ray-box-materials.js',
  'shaders/webgpu/ray-scene.js',
  'shaders/webgpu/ray-water.js',
  'shaders/webgpu/ray-shadow-sampling.js',
  'shaders/webgpu/ray-shadow-local.js',
  'shaders/webgpu/ray-shadow-directional.js',
  'shaders/webgpu/ray-ambient.js',
  'shaders/webgpu/ray-shading.js',
  'shaders/webgpu/ray-shading-reflection.js',
  'shaders/webgpu/ray-lens.js',
  'shaders/webgpu/ray-render.js',
  'shaders/webgpu/ray-fragment.js',
  'shaders/webgpu/ray-pro-gbuffer.js',
  'shaders/webgpu/ray-pro-effects-reflect.js',
  'shaders/webgpu/ray-pro-effects-atmos.js',
  'shaders/webgpu/ray-pro-effects.js',
  'shaders/webgpu/ray-pro-sample.js',
  'shaders/webgpu/ray-finish-tone.js',
  'shaders/webgpu/ray-finish-fast-entry.js',
  'shaders/webgpu/ray-finish-entry.js',
  'shaders/webgpu/ray-primary-entry.js',
  'shaders/webgpu/ray-shade-entry.js',
  'shaders/webgpu/ray-resolve-entry.js',
  'shaders/webgpu/ray-glass-entry.js',
  'shaders/webgpu/ray-specular-entry.js',
  'shaders/webgpu/ray-glossy-entry.js',
  'shaders/webgpu/ray-indirect-entry.js',
  'shaders/webgpu/ray-effects-atmos-entry.js',
];
for (const file of rayFiles) load(file);
// Surface factory needs ray-header coverageSamplePatternWGSL; load after header.
load('shaders/webgpu/character.js');

// Shared continuation / tile / lighting builders (browser load order).
const transportModules = [
  'shaders/webgpu/wgsl-module-selector.js',
  'shaders/webgpu/ray-glass-transport-builder.js',
  'shaders/webgpu/ray-lighting-stage-builder.js',
  'shaders/webgpu/ray-glass-tile.js',
  'shaders/webgpu/ray-specular-transport-builder.js',
  'shaders/webgpu/ray-direct-transport-builder.js',
  'shaders/webgpu/ray-glossy-transport-builder.js',
  'shaders/webgpu/ray-relief-directional.js',
];
for (const file of transportModules) load(file);
load('shaders/webgpu/ray-pass-manifest.js');
load('rhi/webgpu-pro-pipelines.js');

load('shaders/webgpu/ray-atmosphere-cooperative.js');
load('shaders/webgpu/ray-specular-cooperative.js');
load('shaders/webgpu/ray-atmosphere-transport.js');
load('shaders/webgpu/ray-atmosphere-query-budget.js');
const rawRay = ctx.window.EngineShaderChunks.webgpuRay;
const manifest = ctx.window.EngineRayPassManifest;
if (!rawRay?.createRayHeaderWGSL || !manifest?.buildRayPassWGSL) {
  throw new Error('Failed to load webgpu ray shader chunks or pass manifest');
}
const ray = manifest.createRuntimeRaySourceProvider(rawRay);
if (typeof rawRay.createRayCharacterWGSL !== 'function') {
  throw new Error('ray-character createRayCharacterWGSL export missing');
}
const defaultRayCharacterChunkDigest = createHash('sha256')
  .update(rawRay.createRayCharacterWGSL())
  .digest('hex');
if (!manifest.buildDirectTransportWGSL || !manifest.buildGlassTransportWGSL
  || !manifest.buildSpecularTransportWGSL || !manifest.buildGlossyTransportWGSL) {
  throw new Error('Failed to load shared tiled transport builders');
}
if (typeof manifest.getGlassTransportStages !== 'function') {
  throw new Error('Shared getGlassTransportStages missing');
}

/** Strict opt-in: unset/empty/0 baseline; 1 enables dry Glass sky stage; anything else rejects. */
function resolveGlassSkyStageOptIn() {
  const raw = process.env.AIR_GLASS_SKY_STAGE;
  if (raw === undefined || raw === '' || raw === '0') return false;
  if (raw === '1') return true;
  throw new Error(
    `Invalid AIR_GLASS_SKY_STAGE=${JSON.stringify(raw)}; expected unset, 0, or 1`,
  );
}
const glassSkyStageOptIn = resolveGlassSkyStageOptIn();
const reconstructedGlassQA = process.env.AIR_NATIVE_RECONSTRUCTED_GLASS_QA;
if (reconstructedGlassQA !== undefined && !['0', '1'].includes(reconstructedGlassQA)) {
  throw Error('AIR_NATIVE_RECONSTRUCTED_GLASS_QA must be unset, 0, or 1');
}
if (reconstructedGlassQA === '1' && glassSkyStageOptIn) {
  throw Error('Reconstructed Glass QA cannot be combined with Glass Sky');
}

/** Strict opt-in: unset/empty/0 baseline; 1 rewrites dry-relief Glass/Specular solar-lighting only. */
function resolveDirectionalShadowQaOptIn() {
  const raw = process.env.AIR_NATIVE_DIRECTIONAL_SHADOW_QA;
  if (raw === undefined || raw === '' || raw === '0') return false;
  if (raw === '1') return true;
  throw new Error(
    `Invalid AIR_NATIVE_DIRECTIONAL_SHADOW_QA=${JSON.stringify(raw)}; expected unset, 0, or 1`,
  );
}
const directionalShadowQaOptIn = resolveDirectionalShadowQaOptIn();
if (directionalShadowQaOptIn && reconstructedGlassQA === '1') {
  throw new Error('Directional shadow QA cannot be combined with reconstructed Glass QA');
}
if (directionalShadowQaOptIn && glassSkyStageOptIn) {
  throw new Error('Directional shadow QA cannot be combined with Glass Sky stage export');
}

/** Strict opt-in: unset/empty/0 baseline; 1 enables dry relief Glass transmission miss reuse only. */
function resolveGlassTransmissionMissReuseOptIn() {
  const raw = process.env.AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE;
  if (raw === undefined || raw === '' || raw === '0') return false;
  if (raw === '1') return true;
  throw new Error(
    `Invalid AIR_NATIVE_GLASS_TRANSMISSION_MISS_REUSE=${JSON.stringify(raw)}; expected unset, 0, or 1`,
  );
}
const glassTransmissionMissReuseOptIn = resolveGlassTransmissionMissReuseOptIn();
if (glassTransmissionMissReuseOptIn && glassSkyStageOptIn) {
  throw new Error('Glass transmission miss reuse cannot be combined with Glass Sky stage export');
}
if (glassTransmissionMissReuseOptIn && reconstructedGlassQA === '1') {
  throw new Error('Glass transmission miss reuse cannot be combined with reconstructed Glass QA');
}
if (glassTransmissionMissReuseOptIn && directionalShadowQaOptIn) {
  throw new Error('Glass transmission miss reuse cannot be combined with directional shadow QA');
}

/** Strict opt-in: unset/empty/0 baseline; 1 writes indexed shadow BVH QA WGSL only (default ray bytes unchanged). */
function resolveCharacterIndexedShadowBvhOptIn() {
  const raw = process.env.AIR_NATIVE_CHARACTER_INDEXED_SHADOW_BVH;
  if (raw === undefined || raw === '' || raw === '0') return false;
  if (raw === '1') return true;
  throw new Error(
    `Invalid AIR_NATIVE_CHARACTER_INDEXED_SHADOW_BVH=${JSON.stringify(raw)}; expected unset, 0, or 1`,
  );
}
const characterIndexedShadowBvhOptIn = resolveCharacterIndexedShadowBvhOptIn();

/** Strict opt-in: unset/empty/0 baseline; 1 routes indexed shadow BVH into world-dry-relief profile SOURCES. */
function resolveIndexedShadowBvhRuntimeOptIn() {
  const raw = process.env.AIR_NATIVE_INDEXED_SHADOW_BVH_RUNTIME;
  if (raw === undefined || raw === '' || raw === '0') return false;
  if (raw === '1') return true;
  throw new Error(
    `Invalid AIR_NATIVE_INDEXED_SHADOW_BVH_RUNTIME=${JSON.stringify(raw)}; expected unset, 0, or 1`,
  );
}
const indexedShadowBvhRuntimeOptIn = resolveIndexedShadowBvhRuntimeOptIn();
if (indexedShadowBvhRuntimeOptIn && characterIndexedShadowBvhOptIn) {
  throw new Error(
    'AIR_NATIVE_INDEXED_SHADOW_BVH_RUNTIME cannot be combined with AIR_NATIVE_CHARACTER_INDEXED_SHADOW_BVH',
  );
}
if (indexedShadowBvhRuntimeOptIn && glassSkyStageOptIn) {
  throw new Error('Indexed shadow BVH runtime cannot be combined with Glass Sky stage export');
}
if (indexedShadowBvhRuntimeOptIn && reconstructedGlassQA === '1') {
  throw new Error('Indexed shadow BVH runtime cannot be combined with reconstructed Glass QA');
}
if (indexedShadowBvhRuntimeOptIn && directionalShadowQaOptIn) {
  throw new Error('Indexed shadow BVH runtime cannot be combined with directional shadow QA');
}
if (indexedShadowBvhRuntimeOptIn && glassTransmissionMissReuseOptIn) {
  throw new Error('Indexed shadow BVH runtime cannot be combined with Glass transmission miss reuse');
}

const INDEXED_SHADOW_BVH_ROUTED_STAGES = Object.freeze([
  'direct-lighting',
  'direct-solar-visibility',
  'glass-lighting',
  'glass-solar-lighting',
  'glossy-lighting',
  'ray-indirect',
  'specular-lighting',
  'specular-solar-lighting',
]);

function assertIndexedShadowBvhCharacterExports(rawRaySource) {
  if (typeof rawRaySource.createRayCharacterIndexedShadowBvhWGSL !== 'function'
      || typeof rawRaySource.createRayCharacterIndexedShadowBvhQueryWGSL !== 'function') {
    throw new Error('Indexed character shadow BVH exports missing from ray-character.js');
  }
  const baseline = rawRaySource.createRayCharacterWGSL();
  const combined = rawRaySource.createRayCharacterIndexedShadowBvhWGSL();
  const queryOnly = rawRaySource.createRayCharacterIndexedShadowBvhQueryWGSL();
  if (baseline === combined) {
    throw new Error('Indexed character shadow BVH combined chunk must differ from default');
  }
  const routedMarker = 'if (charIndexedShadowBvhActive()) {\n    return indexedCharacterBvhQuery(';
  if (!combined.includes(routedMarker)) {
    throw new Error('Indexed character shadow BVH combined chunk must route characterBvhQuery');
  }
  if (!combined.includes('return indexedCharacterBvhLineVisibility(')) {
    throw new Error('Indexed character shadow BVH combined chunk must route characterBvhLineVisibility');
  }
  if (!queryOnly.includes('fn indexedCharacterBvhQuery(')) {
    throw new Error('Indexed character shadow BVH query export missing indexedCharacterBvhQuery');
  }
  if (!queryOnly.includes('bitcast<u32>(characterTris[b])')) {
    throw new Error('Indexed character shadow BVH must load triangle indices via bitcast<u32>');
  }
  if (!queryOnly.includes('fn indexedCharacterBvhLineVisibility(')) {
    throw new Error('Indexed character shadow BVH query export missing analytic line helper');
  }
  if (!queryOnly.includes('const CHARACTER_INDEXED_SHADOW_BVH_TAG: f32 = 1.0;')) {
    throw new Error('Indexed character shadow BVH query export missing tag constant 1.0');
  }
  return {
    baseline,
    combined,
    queryOnly,
    digests: {
      default: createHash('sha256').update(baseline).digest('hex'),
      indexedRouted: createHash('sha256').update(combined).digest('hex'),
      queryOnly: createHash('sha256').update(queryOnly).digest('hex'),
    },
  };
}

function createIndexedCharacterRayProvider(rawRaySource) {
  return manifest.createRuntimeRaySourceProvider({
    ...rawRaySource,
    createRayCharacterWGSL: rawRaySource.createRayCharacterIndexedShadowBvhWGSL,
  });
}

/**
 * Same params for Glass builder and stage getter.
 * Select by authored water capability, never by a scene/profile name.
 */
function glassTransportParams(params = DEFAULT_PARAMS) {
  return {
    ...params,
    glassSkyStage: glassSkyStageOptIn && params.primaryWater === false,
  };
}

/** Legacy fragment convention only; shared compute uses framebuffer-top-left Y. */
function applyNativeYConvention(wgsl) {
  return wgsl.replace(
    '  baseUv.y = -baseUv.y;\n',
    '  // native: skip browser canvas Y flip\n',
  );
}

function writeWgsl(path, source, legacyFragment = false) {
  writeFileSync(path, legacyFragment ? applyNativeYConvention(source) : source);
}

mkdirSync(outDir, { recursive: true });
mkdirSync(stagedDir, { recursive: true });

const rayWgsl = manifest.buildRayPassWGSL(ray, 'monolithic', { maxSpheres: MAX_SPHERES });
const postWgsl = ctx.window.EngineShaderChunks.webgpuPost.createPostWGSL(SCENE_FORMAT);
const blitWgsl = ctx.window.EngineShaderChunks.webgpuBlit.createBlitWGSL();
const mipmapWgsl = ctx.window.EngineShaderChunks.webgpuMipmap.createMipmapWGSL();

writeWgsl(join(outDir, 'ray.wgsl'), rayWgsl, true);
writeWgsl(join(outDir, 'global-relief-trace.wgsl'), manifest.buildRayPassWGSL(ray, 'trace', {
  maxSpheres: MAX_SPHERES, worldGeometry: true, globalRelief: true,
}));
const POSITIVE_FIELD_INTERVAL_QA = Object.freeze({
  maxSpheres: MAX_SPHERES,
  worldGeometry: true,
  globalRelief: true,
  orbitalGeometry: false,
  primaryWater: false,
  lineLighting: false,
  cloudTransport: false,
  cooperativeAtmosphere: false,
  reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true,
  pointSampleFusion: false,
  reliefSourceCapability: 'overview-v1',
  proPrimarySkyMiss: true,
});
const qaDir = join(outDir, 'qa');
mkdirSync(qaDir, { recursive: true });
const positiveFieldBaseline = manifest.buildRayPassWGSL(ray, 'trace', POSITIVE_FIELD_INTERVAL_QA);
const positiveFieldCandidate = manifest.buildRayPassWGSL(ray, 'trace', {
  ...POSITIVE_FIELD_INTERVAL_QA,
  globalPositiveFieldInterval: true,
});
if (positiveFieldBaseline === positiveFieldCandidate) {
  throw new Error('Global positive field interval QA candidate must differ from baseline');
}
writeWgsl(join(qaDir, 'global-positive-field-interval-baseline.wgsl'), positiveFieldBaseline);
writeWgsl(join(qaDir, 'global-positive-field-interval-candidate.wgsl'), positiveFieldCandidate);
const overviewCellSource = readFileSync(new URL('../../shaders/webgpu/overview-relief-cell.wgsl', import.meta.url), 'utf8');
/** QA-only WGSL; sampled positive->nonpositive bracketing is not a continuous first-root guarantee. */
const OVERVIEW_POSITIVE_RETURN_REFINEMENT_WGSL_UNFILTERED = `// overview-relief-cell-trace: bounded positive-residual refinement (QA, unfiltered arm)
const OVERVIEW_POSITIVE_REFINE_PROBE_BUDGET: u32 = 8u;
const OVERVIEW_POSITIVE_REFINE_FORWARD_M: f32 = 512.0;
const OVERVIEW_DISTANT_GRAZING_MIN_T_M: f32 = 392.0;
const OVERVIEW_POSITIVE_REFINE_BISECT_ITERS: i32 = 12;

fn overviewPositiveResidualDistantGrazing(t: f32, f: f32, tol: f32) -> bool {
  return (f > 0.0) && (abs(f) <= tol) && (t >= OVERVIEW_DISTANT_GRAZING_MIN_T_M);
}

fn overviewPositiveResidualRefine(
  ro: vec3f, rd: vec3f, tangentSpeed: f32, t: f32, f: f32, tExit: f32,
) -> f32 {
  let tol = max(0.05, abs(t) * 1.0e-6);
  if (!overviewPositiveResidualDistantGrazing(t, f, tol)) {
    return t;
  }
  let rdLen = max(length(rd), 1.0e-12);
  let forwardT = min(OVERVIEW_POSITIVE_REFINE_FORWARD_M / rdLen, max(0.0, tExit - t));
  if (forwardT <= 1.0e-6) {
    return t;
  }
  var tPrev = t;
  var fPrev = f;
  var bracketHi = t;
  var found = false;
  for (var i = 1u; i <= OVERVIEW_POSITIVE_REFINE_PROBE_BUDGET; i = i + 1u) {
    let tProbe = t + forwardT * (f32(i) / f32(OVERVIEW_POSITIVE_REFINE_PROBE_BUDGET));
    let fProbe = globalReliefTraceSample(ro + rd * tProbe, rd, tangentSpeed).x;
    if (fPrev > 0.0 && fProbe <= 0.0) {
      bracketHi = tProbe;
      found = true;
      break;
    }
    if (fProbe <= 0.0) {
      return t;
    }
    tPrev = tProbe;
    fPrev = fProbe;
  }
  if (!found) {
    return t;
  }
  var a = tPrev;
  var b = bracketHi;
  for (var j = 0; j < OVERVIEW_POSITIVE_REFINE_BISECT_ITERS; j = j + 1) {
    let m = 0.5 * (a + b);
    let fm = globalReliefTraceSample(ro + rd * m, rd, tangentSpeed).x;
    if (fm > 0.0) {
      a = m;
    } else {
      b = m;
    }
  }
  return 0.5 * (a + b);
}
`;
const OVERVIEW_POSITIVE_RETURN_REFINEMENT_WGSL_RADIAL_GRAZING = `// overview-relief-cell-trace: bounded positive-residual refinement (QA, radial gate)
const OVERVIEW_POSITIVE_REFINE_PROBE_BUDGET: u32 = 8u;
const OVERVIEW_POSITIVE_REFINE_FORWARD_M: f32 = 512.0;
const OVERVIEW_CELL_GRAZING_RADIAL_INCIDENCE: f32 = 0.04;
const OVERVIEW_POSITIVE_REFINE_BISECT_ITERS: i32 = 12;

fn overviewPositiveResidualRadialGrazing(ro: vec3f, rd: vec3f, t: f32, f: f32, tol: f32) -> bool {
  if (!(f > 0.0) || abs(f) > tol) {
    return false;
  }
  let dir = globalReliefDirection(ro + rd * t);
  let rdLen = max(length(rd), 1.0e-12);
  return abs(dot(rd / rdLen, dir)) <= OVERVIEW_CELL_GRAZING_RADIAL_INCIDENCE;
}

fn overviewPositiveResidualRefine(
  ro: vec3f, rd: vec3f, tangentSpeed: f32, t: f32, f: f32, tExit: f32,
) -> f32 {
  let tol = max(0.05, abs(t) * 1.0e-6);
  if (!overviewPositiveResidualRadialGrazing(ro, rd, t, f, tol)) {
    return t;
  }
  let rdLen = max(length(rd), 1.0e-12);
  let forwardT = min(OVERVIEW_POSITIVE_REFINE_FORWARD_M / rdLen, max(0.0, tExit - t));
  if (forwardT <= 1.0e-6) {
    return t;
  }
  var tPrev = t;
  var fPrev = f;
  var bracketHi = t;
  var found = false;
  for (var i = 1u; i <= OVERVIEW_POSITIVE_REFINE_PROBE_BUDGET; i = i + 1u) {
    let tProbe = t + forwardT * (f32(i) / f32(OVERVIEW_POSITIVE_REFINE_PROBE_BUDGET));
    let fProbe = globalReliefTraceSample(ro + rd * tProbe, rd, tangentSpeed).x;
    if (fPrev > 0.0 && fProbe <= 0.0) {
      bracketHi = tProbe;
      found = true;
      break;
    }
    if (fProbe <= 0.0) {
      return t;
    }
    tPrev = tProbe;
    fPrev = fProbe;
  }
  if (!found) {
    return t;
  }
  var a = tPrev;
  var b = bracketHi;
  for (var j = 0; j < OVERVIEW_POSITIVE_REFINE_BISECT_ITERS; j = j + 1) {
    let m = 0.5 * (a + b);
    let fm = globalReliefTraceSample(ro + rd * m, rd, tangentSpeed).x;
    if (fm > 0.0) {
      a = m;
    } else {
      b = m;
    }
  }
  return 0.5 * (a + b);
}
`;
function withOverviewCellStep(source) {
  const sample = ctx.window.EngineWgslModuleSelector.functionRange(source, 'globalReliefTraceSample');
  if (!sample || !source.includes('// overviewReliefSource:overview-v1-no-fine-no-point')) {
    throw new Error('Overview cell candidate requires a specialized overview-v1 trace');
  }
  return source.slice(0, sample.start) + overviewCellSource + source.slice(sample.end);
}
function applyOverviewCellTracePositiveReturnRefinement(source, refinementWgsl) {
  const injectAt = 'fn intersectGlobalReliefDistance(ro: vec3f, rd: vec3f, minT: f32, maxT: f32) -> f32 {';
  if (!source.includes(injectAt)) {
    throw new Error('Overview positive-return QA patch missing intersectGlobalReliefDistance');
  }
  let patched = source.replace(injectAt, `${refinementWgsl}\n${injectAt}`);
  const entryEarly = `  if (abs(f) <= max(0.05, abs(t) * 1.0e-6)) {
    return t;
  }`;
  const entryRefine = `  if (abs(f) <= max(0.05, abs(t) * 1.0e-6)) {
    return overviewPositiveResidualRefine(ro, rd, tangentSpeed, t, f, tExit);
  }`;
  const stepEarly = `    if (abs(fNext) <= tol) {
      return tNext;
    }`;
  const stepRefine = `    if (abs(fNext) <= tol) {
      return overviewPositiveResidualRefine(ro, rd, tangentSpeed, tNext, fNext, tExit);
    }`;
  if (!patched.includes(entryEarly) || !patched.includes(stepEarly)) {
    throw new Error('Overview positive-return QA patch: expected canonical early-return blocks missing');
  }
  if (patched.includes(entryEarly) && patched.includes(stepEarly)) {
    patched = patched.replace(entryEarly, entryRefine).replace(stepEarly, stepRefine);
  }
  const callMarker = 'overviewPositiveResidualRefine(ro, rd, tangentSpeed,';
  const callSites = patched.split(callMarker).length - 1;
  if (callSites !== 2) {
    throw new Error(`Overview positive-return QA patch: expected 2 refine call sites, found ${callSites}`);
  }
  if (patched.includes(entryEarly) || patched.includes(stepEarly)) {
    throw new Error('Overview positive-return QA patch: early-return blocks remain after rewrite');
  }
  return patched;
}
function buildOverviewCellTraceQaShader(source, refinementWgsl) {
  return applyOverviewCellTracePositiveReturnRefinement(withOverviewCellStep(source), refinementWgsl);
}
const overviewCellTraceBase = withOverviewCellStep(positiveFieldBaseline);
writeWgsl(
  join(qaDir, 'overview-relief-cell-trace.wgsl'),
  buildOverviewCellTraceQaShader(positiveFieldBaseline, OVERVIEW_POSITIVE_RETURN_REFINEMENT_WGSL_RADIAL_GRAZING),
);
writeWgsl(
  join(qaDir, 'overview-relief-cell-trace-positive-return-unfiltered.wgsl'),
  buildOverviewCellTraceQaShader(positiveFieldBaseline, OVERVIEW_POSITIVE_RETURN_REFINEMENT_WGSL_UNFILTERED),
);
if (overviewCellTraceBase === buildOverviewCellTraceQaShader(positiveFieldBaseline, OVERVIEW_POSITIVE_RETURN_REFINEMENT_WGSL_RADIAL_GRAZING)) {
  throw new Error('Overview radial-grazing trace QA must differ from cell-step-only baseline');
}
const reliefProfileParams = NATIVE_PROFILES.find((profile) => profile.id === 'world-dry-relief').params;
const overviewCellRuntimeTraceRelief = manifest.buildRayPassWGSL(ray, 'trace', reliefProfileParams);
const overviewCellRuntimeTraceBase = withOverviewCellStep(overviewCellRuntimeTraceRelief);
writeWgsl(join(qaDir, 'overview-relief-cell-runtime-trace.wgsl'), overviewCellRuntimeTraceBase);
const overviewCellRuntimeTraceRadialPositiveReturn = buildOverviewCellTraceQaShader(
  overviewCellRuntimeTraceRelief,
  OVERVIEW_POSITIVE_RETURN_REFINEMENT_WGSL_RADIAL_GRAZING,
);
writeWgsl(
  join(qaDir, 'overview-relief-cell-runtime-trace-positive-return-radial-grazing.wgsl'),
  overviewCellRuntimeTraceRadialPositiveReturn,
);
if (overviewCellRuntimeTraceBase === overviewCellRuntimeTraceRadialPositiveReturn) {
  throw new Error('Overview radial-grazing runtime trace QA must differ from cell-step-only runtime baseline');
}
const intervalShaderQaParams = Object.freeze({
  ...reliefProfileParams,
  cloudTransport: false,
  pointSampleFusion: false,
  cooperativeAtmosphere: false,
  reliefDirectionalBounds: true,
  solarParentDirectionalBounds: true,
  proPrimarySkyMiss: true,
});
const intervalDirectGraph = manifest.buildDirectTransportWGSL(ray, intervalShaderQaParams);
const intervalDirectBaseline = intervalDirectGraph.files['direct-prepare.wgsl'];
const intervalDirectCandidate = manifest.buildDirectTransportWGSL(ray, {
  ...intervalShaderQaParams,
  globalPositiveFieldInterval: true,
}).files['direct-prepare.wgsl'];
const intervalSolarVisibilityBaseline = intervalDirectGraph.files['direct-solar-visibility.wgsl'];
const intervalSolarVisibilityCandidate = manifest.buildDirectTransportWGSL(ray, {
  ...intervalShaderQaParams,
  globalPositiveFieldInterval: true,
}).files['direct-solar-visibility.wgsl'];
let intervalAtmosphereBaseline = manifest.buildRayPassWGSL(ray, 'atmosphere', intervalShaderQaParams);
let intervalAtmosphereCandidate = manifest.buildRayPassWGSL(ray, 'atmosphere', {
  ...intervalShaderQaParams,
  globalPositiveFieldInterval: true,
});
if (intervalShaderQaParams.worldGeometry === true && intervalShaderQaParams.globalRelief === true
    && intervalShaderQaParams.primaryWater === false && intervalShaderQaParams.cloudTransport !== true
    && intervalShaderQaParams.cooperativeAtmosphere !== true) {
  const atmosphereEntry = atomicPassEntryPoint('atmosphere');
  intervalAtmosphereBaseline = ctx.window.EngineAtmosphereQueryBudget.build(
    intervalAtmosphereBaseline, ctx.window.EngineAtmosphereQueryBudget.DEFAULT_ERROR);
  intervalAtmosphereBaseline = ctx.window.EngineWgslModuleSelector.selectStageModuleSource(
    intervalAtmosphereBaseline, atmosphereEntry);
  intervalAtmosphereCandidate = ctx.window.EngineAtmosphereQueryBudget.build(
    intervalAtmosphereCandidate, ctx.window.EngineAtmosphereQueryBudget.DEFAULT_ERROR);
  intervalAtmosphereCandidate = ctx.window.EngineWgslModuleSelector.selectStageModuleSource(
    intervalAtmosphereCandidate, atmosphereEntry);
}
for (const [label, pair] of [
  ['direct-prepare', [intervalDirectBaseline, intervalDirectCandidate]],
  ['direct-solar-visibility', [intervalSolarVisibilityBaseline, intervalSolarVisibilityCandidate]],
  ['atmosphere', [intervalAtmosphereBaseline, intervalAtmosphereCandidate]],
]) {
  const [baseline, candidate] = pair;
  if (baseline === candidate) {
    throw new Error(`Global positive field interval full-scene QA ${label} must differ`);
  }
  writeWgsl(join(qaDir, `global-positive-field-interval-${label}-baseline.wgsl`), baseline);
  writeWgsl(join(qaDir, `global-positive-field-interval-${label}-candidate.wgsl`), candidate);
}
/** WorldDryRelief progressive first-present boot: matched clear-cloud (cloudTransport=false) deferred sky split. */
const progressiveCloudBootParams = Object.freeze({
  ...reliefProfileParams,
  cloudTransport: false,
  cooperativeAtmosphere: false,
  primarySkyDeferred: true,
});
const progressiveCloudBootDirect = manifest.buildDirectTransportWGSL(
  ray,
  progressiveCloudBootParams,
).files['direct-prepare.wgsl'];
let progressiveCloudBootAtmosphere = manifest.buildRayPassWGSL(ray, 'atmosphere', progressiveCloudBootParams);
const atmosphereEntry = atomicPassEntryPoint('atmosphere');
progressiveCloudBootAtmosphere = ctx.window.EngineAtmosphereQueryBudget.build(
  progressiveCloudBootAtmosphere,
  ctx.window.EngineAtmosphereQueryBudget.DEFAULT_ERROR,
);
progressiveCloudBootAtmosphere = ctx.window.EngineWgslModuleSelector.selectStageModuleSource(
  progressiveCloudBootAtmosphere,
  atmosphereEntry,
);
const reliefCanonicalDirect = manifest.buildDirectTransportWGSL(ray, reliefProfileParams).files['direct-prepare.wgsl'];
let reliefCanonicalAtmosphere = manifest.buildRayPassWGSL(ray, 'atmosphere', reliefProfileParams);
reliefCanonicalAtmosphere = ctx.window.EngineAtmosphereQueryBudget.build(
  reliefCanonicalAtmosphere,
  ctx.window.EngineAtmosphereQueryBudget.DEFAULT_ERROR,
);
reliefCanonicalAtmosphere = ctx.window.EngineWgslModuleSelector.selectStageModuleSource(
  reliefCanonicalAtmosphere,
  atmosphereEntry,
);
if (!/if \(hit\.t < 0\.0\) \{ color = vec3f\(0\.0\);/.test(progressiveCloudBootDirect)) {
  throw new Error('Progressive cloud boot direct prepare must seed zero primary MISS');
}
if (/getPrimarySkyColorFromProMiss/.test(progressiveCloudBootDirect)) {
  throw new Error('Progressive cloud boot direct prepare must not retain inline Pro primary-sky MISS');
}
if (/cloudPrimaryRadialPixelCoverage/.test(progressiveCloudBootDirect) || /fn cloudFbm/.test(progressiveCloudBootDirect)) {
  throw new Error('Progressive cloud boot direct prepare must stay clear-cloud');
}
if (progressiveCloudBootDirect === reliefCanonicalDirect) {
  throw new Error('Progressive cloud boot direct prepare must differ from canonical WorldDryRelief export');
}
if (progressiveCloudBootAtmosphere === reliefCanonicalAtmosphere) {
  throw new Error('Progressive cloud boot atmosphere must differ from canonical WorldDryRelief export');
}
if (!/quantizeToF16\(getPrimarySkyColor\(rd\)\)/.test(progressiveCloudBootAtmosphere)) {
  throw new Error('Progressive cloud boot atmosphere missing terminal primary sky reconstruction');
}
writeWgsl(join(qaDir, 'progressive-cloud-boot-direct-prepare.wgsl'), progressiveCloudBootDirect);
writeWgsl(join(qaDir, 'progressive-cloud-boot-atmosphere.wgsl'), progressiveCloudBootAtmosphere);
writeWgsl(join(outDir, 'atmosphere-segment-cooperative.wgsl'),
  ray.createAtmosphereCooperativeSegmentPassWGSL(
    manifest.buildRayPassWGSL(ray, 'atmosphere', {
      maxSpheres: MAX_SPHERES, worldGeometry: true, globalRelief: true, primaryWater: false,
    }), { worldGeometry: true, primaryWater: false }));
writeWgsl(join(outDir, 'atmosphere-composite-cooperative.wgsl'),
  ray.createAtmosphereCooperativeCompositePassWGSL(
    manifest.buildRayPassWGSL(ray, 'atmosphere', {
      maxSpheres: MAX_SPHERES, worldGeometry: true, globalRelief: true, primaryWater: false, primarySkyDeferred: true,
    }), { worldGeometry: true, primaryWater: false, clouds: false, primarySkyDeferred: true }));
writeFileSync(join(outDir, 'liquid-interface.wgsl'), ray.createRayLiquidWGSL());
const characterSurface = ctx.window.EngineCharacterShaders?.surface;
if (typeof characterSurface !== 'string' || !characterSurface) {
  throw new Error('Failed to load shared character surface WGSL from character.js');
}
// Exact shared surface factory bytes; no native Y rewrite or shader fork.
writeFileSync(join(outDir, 'character.wgsl'), characterSurface);
writeFileSync(join(outDir, 'rigid-pro.wgsl'), RIGID_PRO_SURFACE_WGSL);
writeFileSync(join(outDir, 'local-fog-compose.wgsl'), createLocalFogComposeWGSL({preparedView:true}));
writeFileSync(join(outDir, 'rocket-plume.wgsl'), createRocketPlumeWGSL({metricDepth:true}));
writeFileSync(join(outDir, 'post.wgsl'), postWgsl);
writeFileSync(join(outDir, 'post-tiles.wgsl'), ctx.window.EngineShaderChunks.webgpuPost.createTileVelocityWGSL());
writeFileSync(join(outDir, 'blit.wgsl'), blitWgsl);
writeFileSync(join(outDir, 'blit-upscale.wgsl'), ctx.window.EngineShaderChunks.webgpuBlit.createBlitWGSL({upscale:true}));
writeFileSync(join(outDir, 'mipmap.wgsl'), mipmapWgsl);
writeFileSync(join(outDir, 'exposure-meter.wgsl'), createExposureMeterWGSL());

const sceneAbi = deriveSceneAbi(rayWgsl);
writeFileSync(join(outDir, 'ray-scene-abi.json'), `${JSON.stringify(sceneAbi, null, 2)}\n`);
writeFileSync(join(outDir, 'ray-scene-abi.rs'), emitSceneAbiRust(sceneAbi));
writeFileSync(join(outDir, 'ray-resource-contract.json'),
  `${JSON.stringify(ctx.window.EngineWebGPUProPipelines.getProResourceContracts(), null, 2)}\n`);

for (const passId of manifest.PRO_RENDER_PASS_ORDER) {
  const passWgsl = manifest.buildRayPassWGSL(ray, passId, { maxSpheres: MAX_SPHERES });
  writeWgsl(join(outDir, `ray-${passId}.wgsl`), passWgsl);
}

const STAGE_CONTRACTS = [
  {
    id: 'direct',
    stages: manifest.DIRECT_TRANSPORT_STAGES,
    build: (params = DEFAULT_PARAMS) => manifest.buildDirectTransportWGSL(ray, { ...params }),
  },
  {
    id: 'glass',
    // Dynamic descriptors: getter must receive the exact same params as buildGlassTransportWGSL.
    stages: (params) => manifest.getGlassTransportStages(params),
    build: (params) => manifest.buildGlassTransportWGSL(ray, params),
  },
  {
    id: 'specular',
    stages: params => manifest.getSpecularTransportStages(params),
    build: (params = DEFAULT_PARAMS) => manifest.buildSpecularTransportWGSL(ray, {
      ...params, reliefDirectionalBounds: params.globalRelief === true && params.worldGeometry === true && params.primaryWater === false,
      solarParentDirectionalBounds: params.globalRelief === true && params.worldGeometry === true
        && params.primaryWater === false && params.cloudTransport === false,
    }),
  },
  {
    id: 'glossy',
    stages: manifest.GLOSSY_TRANSPORT_STAGES,
    build: (params = DEFAULT_PARAMS) => manifest.buildGlossyTransportWGSL(ray, { ...params }),
  },
];

/** Atomic Pro passes exported per scene profile and for Full generic lookup. */
const PROFILE_ATOMIC_PASS_IDS = Object.freeze([
  'resolve', 'indirect', 'atmosphere', 'output', 'outputDof',
]);

const SAFE_STAGE_FILE = /^(direct|glass|specular|glossy)-(prepare|center|rays|expand|lighting|sky-lighting|solar-visibility|solar-lighting|compose)\.wgsl$/;

function resolveContractParams(contract, params = DEFAULT_PARAMS) {
  if (contract.id === 'direct') return { ...params,
    proPrimarySkyMiss: params.worldGeometry === true && params.cooperativeAtmosphere !== true };
  return contract.id === 'glass' ? glassTransportParams(params) : { ...params };
}

function resolveContractStages(contract, params) {
  return typeof contract.stages === 'function' ? contract.stages(params) : contract.stages;
}

function stageRecords(stages, graph, filePrefix) {
  return stages.map((stage) => ({
    id: stage.id,
    file: `${filePrefix}/${stage.file}`,
    entryPoint: graph.manifest.entryPoint,
    readonly: !!stage.readonly,
    ...(stage.workgroupsZ != null ? { workgroupsZ: stage.workgroupsZ } : {}),
  }));
}

function writeStageGraphFiles(graph, stages, directory, label) {
  if (!graph?.files || !graph?.manifest?.entryPoint) {
    throw new Error(`Staged transport graph missing for ${label}`);
  }
  const expectedFiles = stages.map((stage) => stage.file);
  for (const fileName of expectedFiles) {
    if (!SAFE_STAGE_FILE.test(fileName)) {
      throw new Error(`Invalid staged filename: ${fileName}`);
    }
    const source = graph.files[fileName];
    if (typeof source !== 'string' || !source) {
      throw new Error(`Missing staged WGSL ${label}/${fileName}`);
    }
    writeWgsl(join(directory, fileName), source);
  }
  for (const fileName of Object.keys(graph.files)) {
    if (!expectedFiles.includes(fileName)) {
      throw new Error(`Unexpected staged file for ${label}: ${fileName}`);
    }
  }
}

function atomicPassEntryPoint(passId) {
  const pass = manifest.listRayPasses().find((entry) => entry.id === passId);
  const entryPoint = pass?.entryPoints?.compute;
  if (typeof entryPoint !== 'string' || !entryPoint) {
    throw new Error(`Missing compute entryPoint for atomic pass ${passId}`);
  }
  return entryPoint;
}

function buildProfileGraph(contract, rayProvider, graphParams, profileId, reconstructed) {
  if (reconstructed) {
    return manifest.buildGlassTransportWGSL(rayProvider, graphParams, { reconstructLeaf: true });
  }
  if (contract.id === 'direct') {
    return manifest.buildDirectTransportWGSL(rayProvider, graphParams);
  }
  if (contract.id === 'glass') {
    return manifest.buildGlassTransportWGSL(rayProvider, graphParams);
  }
  if (contract.id === 'specular') {
    return manifest.buildSpecularTransportWGSL(rayProvider, {
      ...graphParams,
      reliefDirectionalBounds: graphParams.globalRelief === true && graphParams.worldGeometry === true
        && graphParams.primaryWater === false,
      solarParentDirectionalBounds: graphParams.globalRelief === true && graphParams.worldGeometry === true
        && graphParams.primaryWater === false && graphParams.cloudTransport === false,
    });
  }
  if (contract.id === 'glossy') {
    return manifest.buildGlossyTransportWGSL(rayProvider, graphParams);
  }
  throw new Error(`Unknown staged contract for profile ${profileId}`);
}

function emitSceneProfile(profile, rayProvider, {
  profileDir,
  filePrefix,
  profileSourceFiles = null,
  reliefQaSidecars = false,
}) {
  mkdirSync(profileDir, { recursive: true });
  const params = { ...profile.params };
  const traceRel = `${filePrefix}/ray-trace.wgsl`;
  const tracePath = join(profileDir, 'ray-trace.wgsl');
  writeWgsl(tracePath, manifest.buildRayPassWGSL(rayProvider, 'trace', params));
  if (profileSourceFiles) profileSourceFiles.push(traceRel);

  const graphs = [];
  for (const contract of STAGE_CONTRACTS) {
    let graphParams = resolveContractParams(contract, params);
    if (glassTransmissionMissReuseOptIn
        && profile.id === 'world-dry-relief'
        && contract.id === 'glass') {
      graphParams = { ...graphParams, glassTransmissionMissReuse: true };
    }
    const stageList = resolveContractStages(contract, graphParams);
    const reconstructed = reconstructedGlassQA === '1'
        && profile.id === 'world-dry-relief' && contract.id === 'glass';
    let graph = buildProfileGraph(contract, rayProvider, graphParams, profile.id, reconstructed);
    if (directionalShadowQaOptIn
        && profile.id === 'world-dry-relief'
        && (contract.id === 'glass' || contract.id === 'specular')) {
      if (!ctx.window.EngineDirectionalShadowQa?.applyOrbitDirectionalShadowGraph) {
        throw new Error('Shared directional shadow QA builder missing');
      }
      graph = ctx.window.EngineDirectionalShadowQa.applyOrbitDirectionalShadowGraph(
        graph,
        ctx.window.EngineGlassTransportBuilder.functionRange,
        ctx.window.EngineLightingStageBuilder.DIRECTIONAL_SHADOW_QA_SOLAR_FILES,
      );
    }
    writeStageGraphFiles(graph, stageList, profileDir, `${profile.id}/${contract.id}`);
    if (reliefQaSidecars && directionalShadowQaOptIn && profile.id === 'world-dry-relief') {
      if (contract.id === 'glass' && graph.files['glass-solar-lighting.wgsl']) {
        writeWgsl(join(qaDir, 'orbit-directional-shadow-glass-solar-lighting.wgsl'),
          graph.files['glass-solar-lighting.wgsl']);
      }
      if (contract.id === 'specular' && graph.files['specular-solar-lighting.wgsl']) {
        writeWgsl(join(qaDir, 'orbit-directional-shadow-specular-solar-lighting.wgsl'),
          graph.files['specular-solar-lighting.wgsl']);
      }
    }
    if (reliefQaSidecars && profile.id === 'world-dry-relief' && contract.id === 'glass') {
      const compact = manifest.buildGlassTransportWGSL(
        ray, { ...graphParams, glassSkyStage: false, glassTransmissionMissReuse: false },
        { reconstructLeaf: true },
      );
      if (compact.manifest.bytesPerPixel !== 912) throw Error('Unexpected Glass QA stride');
      for (const [file, source] of Object.entries(compact.files)) {
        writeWgsl(join(qaDir, `reconstructed-${file}`), source);
      }
    }
    if (reliefQaSidecars && profile.id === 'world-dry-relief' && contract.id === 'specular') {
      const solar = indexedShadowBvhRuntimeOptIn
        ? buildProfileGraph(contract, ray, graphParams, profile.id, reconstructed)
          .files['specular-solar-lighting.wgsl']
        : readFileSync(join(profileDir, 'specular-solar-lighting.wgsl'), 'utf8');
      const pair = buildSpecularCooperativeQaPair(solar, ray, ctx.window.EngineWgslModuleSelector);
      writeWgsl(join(qaDir, 'cooperative-native-sky.wgsl'), pair.sky);
      writeWgsl(join(qaDir, 'cooperative-native-solar-remainder.wgsl'), pair.remainder);
    }
    const stages = stageRecords(stageList, graph, filePrefix);
    if (profileSourceFiles) {
      for (const stage of stages) profileSourceFiles.push(stage.file);
    }
    graphs.push({
      id: contract.id,
      ...(contract.id === 'direct' ? { params: graphParams } : {}),
      entryPoint: graph.manifest.entryPoint,
      bytesPerPixel: graph.manifest.bytesPerPixel,
      stageOrder: Array.from(graph.manifest.stageOrder),
      stages,
      manifest: graph.manifest,
    });
  }

  const passes = PROFILE_ATOMIC_PASS_IDS.map((passId) => {
    const entryPoint = atomicPassEntryPoint(passId);
    const file = `${filePrefix}/ray-${passId}.wgsl`;
    let code = manifest.buildRayPassWGSL(rayProvider, passId, params);
    if (passId === 'atmosphere' && params.worldGeometry === true && params.globalRelief === true
        && params.primaryWater === false && params.cloudTransport !== true && params.cooperativeAtmosphere !== true) {
      code = ctx.window.EngineAtmosphereQueryBudget.build(code, ctx.window.EngineAtmosphereQueryBudget.DEFAULT_ERROR);
      code = ctx.window.EngineWgslModuleSelector.selectStageModuleSource(code, entryPoint);
    }
    writeWgsl(join(profileDir, `ray-${passId}.wgsl`), code);
    if (profileSourceFiles) profileSourceFiles.push(file);
    return { id: passId, file, entryPoint };
  });

  return {
    id: profile.id,
    params,
    traceFile: traceRel,
    graphs,
    passes,
  };
}

const graphRecords = [];
for (const contract of STAGE_CONTRACTS) {
  const params = resolveContractParams(contract, DEFAULT_PARAMS);
  const stages = resolveContractStages(contract, params);
  const graph = contract.build(params);
  writeStageGraphFiles(graph, stages, stagedDir, contract.id);
  graphRecords.push({
    id: contract.id,
    ...(contract.id === 'direct' ? { params } : {}),
    entryPoint: graph.manifest.entryPoint,
    bytesPerPixel: graph.manifest.bytesPerPixel,
    stageOrder: Array.from(graph.manifest.stageOrder),
    stages: stageRecords(stages, graph, STAGED_SUBDIR),
    manifest: graph.manifest,
  });
}

const stagedManifest = {
  schemaVersion: 1,
  params: { ...DEFAULT_PARAMS },
  subdirectory: STAGED_SUBDIR,
  graphs: graphRecords,
};
writeFileSync(
  join(outDir, 'ray-staged-manifest.json'),
  `${JSON.stringify(stagedManifest, null, 2)}\n`,
);
writeFileSync(join(outDir, 'ray-staged-sources.rs'),
  '// Generated from the shared stage catalog.\n'
  + 'pub const SOURCES: &[(&str, &str)] = &[\n'
  + graphRecords.flatMap(graph => graph.stages).map(stage =>
    `    (${JSON.stringify(stage.file)}, include_str!(${JSON.stringify(stage.file)})),`).join('\n')
  + '\n];\n');

const indexedShadowBvhExports = (characterIndexedShadowBvhOptIn || indexedShadowBvhRuntimeOptIn)
  ? assertIndexedShadowBvhCharacterExports(rawRay)
  : null;
const indexedCharacterRay = indexedShadowBvhExports
  ? createIndexedCharacterRayProvider(rawRay)
  : null;

const profileRecords = [];
const profileSourceFiles = [];
for (const profile of NATIVE_PROFILES) {
  const profileDir = join(outDir, PROFILE_SUBDIR, profile.id);
  const filePrefix = `${PROFILE_SUBDIR}/${profile.id}`;
  const rayProvider = indexedShadowBvhRuntimeOptIn && profile.id === 'world-dry-relief'
    ? indexedCharacterRay
    : ray;
  profileRecords.push(emitSceneProfile(profile, rayProvider, {
    profileDir,
    filePrefix,
    profileSourceFiles,
    reliefQaSidecars: true,
  }));
}

if (indexedShadowBvhRuntimeOptIn) {
  const reliefDir = join(outDir, PROFILE_SUBDIR, 'world-dry-relief');
  for (const stage of INDEXED_SHADOW_BVH_ROUTED_STAGES) {
    const source = readFileSync(join(reliefDir, `${stage}.wgsl`), 'utf8');
    if (!source.includes('if (charIndexedShadowBvhActive())')) {
      throw new Error(`Indexed shadow BVH runtime profile ${stage} missing indexed shadow BVH routing`);
    }
    if (!source.includes('fn characterBvhQuery(')) {
      throw new Error(`Indexed shadow BVH runtime profile ${stage} missing legacy characterBvhQuery fallback`);
    }
  }
  const traceIndexed = readFileSync(join(reliefDir, 'ray-trace.wgsl'), 'utf8');
  const traceBaseline = manifest.buildRayPassWGSL(ray, 'trace',
    NATIVE_PROFILES.find((entry) => entry.id === 'world-dry-relief').params);
  if (traceIndexed === traceBaseline) {
    throw new Error('Indexed shadow BVH runtime world-dry-relief trace must differ from baseline export');
  }
  if (!traceIndexed.includes('fn traceCharacter(')) {
    throw new Error('Indexed shadow BVH runtime trace must preserve traceCharacter raster path');
  }
  console.log(
    `Wrote indexed shadow BVH runtime into ${PROFILE_SUBDIR}/world-dry-relief `
    + `(${INDEXED_SHADOW_BVH_ROUTED_STAGES.length} routed stages)`,
  );
}

const atomicPasses = PROFILE_ATOMIC_PASS_IDS.map((passId) => ({
  id: passId,
  file: `ray-${passId}.wgsl`,
  entryPoint: atomicPassEntryPoint(passId),
}));
writeFileSync(
  join(outDir, 'ray-atomic-manifest.json'),
  `${JSON.stringify({ schemaVersion: 1, passes: atomicPasses }, null, 2)}\n`,
);
writeFileSync(join(outDir, 'ray-atomic-sources.rs'),
  '// Generated Full-profile atomic Pro pass lookup.\n'
  + 'pub const SOURCES: &[(&str, &str)] = &[\n'
  + atomicPasses.map((pass) =>
    `    (${JSON.stringify(pass.file)}, include_str!(${JSON.stringify(pass.file)})),`).join('\n')
  + '\n];\n');

const nativeProfiles = {
  schemaVersion: 1,
  profiles: profileRecords,
};
writeFileSync(
  join(outDir, 'ray-native-profiles.json'),
  `${JSON.stringify(nativeProfiles, null, 2)}\n`,
);
writeFileSync(join(outDir, 'ray-native-profiles.rs'),
  '// Generated from native scene capability profiles.\n'
  + 'pub const SOURCES: &[(&str, &str)] = &[\n'
  + profileSourceFiles.map((file) =>
    `    (${JSON.stringify(file)}, include_str!(${JSON.stringify(file)})),`).join('\n')
  + '\n];\n'
  + 'pub const CAPABILITIES: &[(&str, bool, bool, bool)] = &[\n'
  + [{id: 'full', params: DEFAULT_PARAMS}, ...NATIVE_PROFILES].map(({id, params}) =>
    `    (${JSON.stringify(id)}, ${params.worldGeometry}, ${params.primaryWater}, ${params.lineLighting}),`).join('\n')
  + '\n];\n'
  + 'pub const GLOBAL_RELIEF_CAPABILITIES: &[(&str, bool)] = &[\n'
  + [{id: 'full', params: DEFAULT_PARAMS}, ...NATIVE_PROFILES].map(({id, params}) =>
    `    (${JSON.stringify(id)}, ${params.globalRelief === true}),`).join('\n')
  + '\n];\n'
  + 'pub const ORBITAL_GEOMETRY_CAPABILITIES: &[(&str, bool)] = &[\n'
  + [{id: 'full', params: DEFAULT_PARAMS}, ...NATIVE_PROFILES].map(({id, params}) =>
    `    (${JSON.stringify(id)}, ${orbitalGeometryCapability(params)}),`).join('\n')
  + '\n];\n');

writeFileSync(
  join(outDir, 'indexed-shadow-bvh-runtime-contract.json'),
  `${JSON.stringify({
    schemaVersion: 1,
    optIn: 'AIR_NATIVE_INDEXED_SHADOW_BVH_RUNTIME',
    enabled: indexedShadowBvhRuntimeOptIn,
    profileId: 'world-dry-relief',
  ...(indexedShadowBvhRuntimeOptIn ? {
      routedStages: [...INDEXED_SHADOW_BVH_ROUTED_STAGES],
      characterChunkDigest: indexedShadowBvhExports.digests,
      headerTag: { wgsl: 'const CHARACTER_INDEXED_SHADOW_BVH_TAG: f32 = 1.0;', value: 1.0 },
    } : {}),
  }, null, 2)}\n`,
);

if (createHash('sha256').update(rawRay.createRayCharacterWGSL()).digest('hex') !== defaultRayCharacterChunkDigest) {
  throw new Error('createRayCharacterWGSL must remain byte-identical for default native assembly');
}
if (characterIndexedShadowBvhOptIn) {
  const { baseline, combined, queryOnly, digests } = indexedShadowBvhExports;
  writeFileSync(join(qaDir, 'character-indexed-shadow-bvh.wgsl'), combined);
  writeFileSync(join(qaDir, 'character-indexed-shadow-bvh-query.wgsl'), queryOnly);

  const reliefProfile = NATIVE_PROFILES.find((entry) => entry.id === 'world-dry-relief');
  if (!reliefProfile) throw new Error('world-dry-relief profile missing from NATIVE_PROFILES');
  const indexedReliefId = 'world-dry-relief-indexed-shadow-bvh';
  const indexedReliefDir = join(qaDir, indexedReliefId);
  const indexedFilePrefix = `qa/${indexedReliefId}`;
  const indexedReliefRecord = emitSceneProfile(reliefProfile, indexedCharacterRay, {
    profileDir: indexedReliefDir,
    filePrefix: indexedFilePrefix,
    reliefQaSidecars: false,
  });
  const canonicalTrace = readFileSync(
    join(outDir, PROFILE_SUBDIR, 'world-dry-relief', 'ray-trace.wgsl'),
    'utf8',
  );
  const indexedTrace = readFileSync(join(indexedReliefDir, 'ray-trace.wgsl'), 'utf8');
  for (const stage of ['direct-lighting', 'direct-solar-visibility', 'glass-lighting',
    'glass-solar-lighting', 'glossy-lighting', 'ray-indirect', 'specular-lighting',
    'specular-solar-lighting']) {
    const source = readFileSync(join(indexedReliefDir, `${stage}.wgsl`), 'utf8');
    if (!source.includes('if (charIndexedShadowBvhActive())')) {
      throw new Error(`Indexed relief QA profile ${stage} missing indexed shadow BVH routing`);
    }
  }
  if (!indexedTrace.includes('fn traceCharacter(') || !canonicalTrace.includes('fn traceCharacter(')) {
    throw new Error('Indexed relief QA profile must preserve traceCharacter raster path');
  }
  const indexedReliefManifest = {
    schemaVersion: 1,
    optIn: 'AIR_NATIVE_CHARACTER_INDEXED_SHADOW_BVH',
    baselineProfileId: reliefProfile.id,
    profile: indexedReliefRecord,
    characterChunkDigest: digests,
  };
  writeFileSync(
    join(qaDir, `${indexedReliefId}-manifest.json`),
    `${JSON.stringify(indexedReliefManifest, null, 2)}\n`,
  );
  console.log(
    `Wrote indexed character shadow BVH QA (${combined.length} chars combined, `
    + `${queryOnly.length} chars query-only) and ${indexedReliefId} profile under ${qaDir}`,
  );
}

console.log(`Wrote shaders to ${outDir}`);
console.log(`Wrote character.wgsl (${characterSurface.length} chars) from shared surface factory`);
console.log(`Wrote staged transports to ${stagedDir}`);
console.log(`Wrote native profiles to ${join(outDir, PROFILE_SUBDIR)}`);
console.log(`Wrote Full atomic lookup to ${join(outDir, 'ray-atomic-manifest.json')}`);
console.log('Ray passes:', manifest.listRayPasses().map((p) => `${p.id}(${p.status})`).join(', '));
console.log(
  'Staged graphs:',
  graphRecords.map((g) => `${g.id}:${g.stages.length}@${g.bytesPerPixel}B`).join(', '),
);
console.log(
  'Native profiles:',
  profileRecords.map((p) =>
    `${p.id}:` + p.graphs.map((g) => `${g.id}@${g.bytesPerPixel}B`).join('+')).join(', '),
);

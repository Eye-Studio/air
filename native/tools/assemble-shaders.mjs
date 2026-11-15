/**
 * Assembles browser WGSL shader chunks into static .wgsl files for the native host.
 * Uses the same ray-pass-manifest as the web build, including tiled continuation graphs.
 *
 * Options:
 *   --out-dir <path> | --out-dir=<path>
 *     Write generated outputs under <path> (tests use a temp dir; default is
 *     native/shaders/generated). Never implied by CWD alone.
 *   --relief-source-capability single-point-v3 --point-sample-fusion
 *     Isolated dry-clear relief profile only; requires a nondefault --out-dir.
 *     --no-global-support-step retains the prior fused root step for comparison.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExposureMeterWGSL } from '../../shaders/webgpu/exposure-meter.mjs';
import vm from 'node:vm';
import { compactDrySpecular } from './compact-dry-specular.mjs';
import { registerWaterSecondaryGeometry } from '../../shaders/webgpu/water-secondary-registration.mjs';
import { registerOverviewReliefSource } from '../../shaders/webgpu/overview-relief-registration.mjs';
import { registerRegionalReliefSource } from '../../shaders/webgpu/regional-relief-registration.mjs';
import { registerSinglePointReliefSource } from '../../shaders/webgpu/single-point-relief-registration.mjs';
import { registerPointSampleFusion } from '../../shaders/webgpu/point-sample-fusion-registration.mjs';
import { registerPointPairReliefSource } from '../../shaders/webgpu/point-pair-relief-registration.mjs';
import { registerSunlessAtmosphere } from '../../shaders/webgpu/sunless-atmosphere.mjs';
import { registerGlobalSupportStep } from '../../shaders/webgpu/global-support-step.mjs';
import { applySecondaryTransportOrigins } from '../../shaders/webgpu/secondary-transport-origins.mjs';
import { deriveSceneAbi, emitSceneAbiRust } from './scene-abi.mjs';
import { RIGID_PRO_SURFACE_WGSL } from '../../shaders/webgpu/rigid-pro-surface.mjs';
import { createRocketPlumeWGSL } from '../../shaders/webgpu/rocket-plume.mjs';
import { createLocalFogComposeWGSL } from '../../shaders/webgpu/local-fog-compose.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const nativeDir = join(__dirname, '..');
const root = join(nativeDir, '..');
const secondaryOriginExport=process.env.AIR_SECONDARY_TRANSPORT_ORIGINS;
if(secondaryOriginExport!==undefined&&!['0','1'].includes(secondaryOriginExport))
  throw Error('Strict AIR_SECONDARY_TRANSPORT_ORIGINS flag required');
if(secondaryOriginExport==='1'&&!process.argv.slice(2).some(arg=>arg==='--out-dir'||arg.startsWith('--out-dir=')))
  throw Error('Secondary transport origin export requires an isolated --out-dir');
const localShadowQueryExport=process.env.AIR_LOCAL_SHADOW_QUERIES;
if(localShadowQueryExport!==undefined&&!['0','1'].includes(localShadowQueryExport))throw Error('Strict AIR_LOCAL_SHADOW_QUERIES flag required');
const primarySkyQueryExport=process.env.AIR_PRIMARY_SKY_QUERIES;
if(primarySkyQueryExport!==undefined&&!['0','1'].includes(primarySkyQueryExport))throw Error('Strict AIR_PRIMARY_SKY_QUERIES flag required');
const primarySolarQueryExport=process.env.AIR_PRIMARY_SOLAR_QUERIES;
if(primarySolarQueryExport!==undefined&&!['0','1'].includes(primarySolarQueryExport))throw Error('Strict AIR_PRIMARY_SOLAR_QUERIES flag required');
if(primarySolarQueryExport==='1'&&primarySkyQueryExport!=='1')throw Error('Primary solar query export requires AIR_PRIMARY_SKY_QUERIES=1');
if(primarySkyQueryExport==='1'&&localShadowQueryExport==='1'&&primarySolarQueryExport!=='1')
  throw Error('Primary sky and local shadow query exports are mutually exclusive unless AIR_PRIMARY_SOLAR_QUERIES=1 is explicit');
if(primarySkyQueryExport==='1'&&process.argv[2]!=='--out-dir'&&!process.argv[2]?.startsWith('--out-dir='))
  throw Error('Primary sky query export requires isolated --out-dir');
if(localShadowQueryExport==='1'&&process.argv[2]!=='--out-dir'&&!process.argv[2]?.startsWith('--out-dir='))
  throw Error('Shadow query export requires isolated --out-dir');
const MAX_SPHERES = 32;
const SCENE_FORMAT = 'rgba16float';
const STAGED_SUBDIR = 'ray-staged';
const PROFILE_SUBDIR = 'ray-profiles';
const DEFAULT_PARAMS = Object.freeze({
  maxSpheres: MAX_SPHERES,
  worldGeometry: true,
  primaryWater: true,
  lineLighting: true,
  globalSupportStep: false,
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
    id: 'world-dry-lit',
    params: Object.freeze({
      maxSpheres: MAX_SPHERES,
      worldGeometry: true,
      primaryWater: false,
      lineLighting: true,
      orbitalGeometry: false,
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

// Undefined cloudTransport means enabled in the shared factory. Keep stock
// profiles intact; only the isolated opt-in adds explicitly clear variants.
const EXPORT_PROFILES = primarySkyQueryExport === '1'
  ? [...NATIVE_PROFILES, ...NATIVE_PROFILES
    .filter(({ params }) => params.worldGeometry === true && params.primaryWater === false
      && params.cooperativeAtmosphere !== true)
    .map(({ id, params }) => ({ id: `${id}-clear-sky`,
      params: { ...params, cloudTransport: false, cooperativeAtmosphere: false } }))]
  : NATIVE_PROFILES;

function orbitalGeometryCapability(params) {
  const value = params.orbitalGeometry;
  if (value !== undefined && typeof value !== 'boolean') throw TypeError('orbitalGeometry capability must be boolean');
  return value !== false;
}

function resolveOutDir(argv) {
  let directory;
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--point-sample-fusion') { pointSampleFusionExport = true; continue; }
    if (arg === '--no-global-support-step') { globalSupportStepExport = false; continue; }
    if (arg === '--relief-source-capability' || arg.startsWith('--relief-source-capability=')) {
      reliefSourceExport = arg.includes('=') ? arg.slice(arg.indexOf('=') + 1) : argv[++i];
      if (reliefSourceExport !== 'single-point-v3') throw Error('Isolated relief source requires single-point-v3');
      continue;
    }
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

let reliefSourceExport = null;
let pointSampleFusionExport = false;
let globalSupportStepExport = true;
const outDir = resolveOutDir(process.argv);
const directoryKey=path=>process.platform==='win32'?resolve(path).toLowerCase():resolve(path);
if ((reliefSourceExport || pointSampleFusionExport || !globalSupportStepExport)
    && (!process.argv.slice(2).some(arg => arg === '--out-dir' || arg === '--output-dir' || arg.startsWith('--out-dir='))
      || directoryKey(outDir) === directoryKey(join(nativeDir, 'shaders', 'generated'))))
  throw Error('Relief source export requires an isolated --out-dir');
if (pointSampleFusionExport && !reliefSourceExport) throw Error('Point sample fusion requires single-point-v3 relief source');

function hostSourceParams(params) {
  const isolatedRelief = reliefSourceExport && params.globalRelief === true && params.primaryWater === false;
  return { ...params,
    ...(isolatedRelief ? { reliefSourceCapability: reliefSourceExport, cloudTransport: false,
      pointSampleFusion: pointSampleFusionExport } : {}),
    globalSupportStep: Boolean(isolatedRelief && pointSampleFusionExport && globalSupportStepExport),
  };
}
if(secondaryOriginExport==='1'&&directoryKey(outDir)===directoryKey(join(nativeDir,'shaders','generated')))
  throw Error('Secondary transport origin export cannot overwrite default generated shaders');
if(localShadowQueryExport==='1'&&directoryKey(outDir)===directoryKey(join(nativeDir,'shaders','generated')))
  throw Error('Shadow query export cannot replace the ordinary generated bank');
if(primarySkyQueryExport==='1'&&directoryKey(outDir)===directoryKey(join(nativeDir,'shaders','generated')))
  throw Error('Primary sky query export cannot replace the ordinary generated bank');
const stagedDir = join(outDir, STAGED_SUBDIR);

const ctx = { window: { EngineShaderChunks: {}, EngineRayPassManifest: null } };
registerWaterSecondaryGeometry(ctx.window);
registerOverviewReliefSource(ctx.window);
registerRegionalReliefSource(ctx.window);
registerSinglePointReliefSource(ctx.window);
registerPointSampleFusion(ctx.window);
registerPointPairReliefSource(ctx.window);
registerSunlessAtmosphere(ctx.window);
registerGlobalSupportStep(ctx.window);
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
  'shaders/webgpu/ray-dof-prefilter.js',
  'shaders/webgpu/ray-dof-reduce.js',
  'shaders/webgpu/ray-dof-binned-gather.js',
  'shaders/webgpu/ray-dof-disc-gather.js',
  'shaders/webgpu/ray-dof-area-gather.js',
  'shaders/webgpu/ray-dof-coherent.js',
  'shaders/webgpu/ray-dof-split.js',
  'shaders/webgpu/ray-dof-reactive.js',
  'shaders/webgpu/ray-dof-composite.js',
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
  'shaders/webgpu/ray-direct-shadow-query-builder.js',
  'shaders/webgpu/ray-direct-sky-query-builder.js',
  'shaders/webgpu/ray-direct-solar-query-builder.js',
  'shaders/webgpu/ray-direct-query-composer.js',
  'shaders/webgpu/ray-glossy-transport-builder.js',
  'shaders/webgpu/ray-relief-directional.js',
];
for (const file of transportModules) load(file);
load('shaders/webgpu/ray-pass-manifest.js');
load('rhi/webgpu-pro-pipelines.js');

load('shaders/webgpu/ray-atmosphere-cooperative.js');
load('shaders/webgpu/ray-atmosphere-transport.js');
load('shaders/webgpu/ray-atmosphere-query-budget.js');
const rawRay = ctx.window.EngineShaderChunks.webgpuRay;
const manifest = ctx.window.EngineRayPassManifest;
if (!rawRay?.createRayHeaderWGSL || !manifest?.buildRayPassWGSL) {
  throw new Error('Failed to load webgpu ray shader chunks or pass manifest');
}
const ray = manifest.createRuntimeRaySourceProvider(rawRay);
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
writeFileSync(join(outDir, 'rocket-plume.wgsl'), createRocketPlumeWGSL({metricDepth:true,litSmoke:true}));
writeFileSync(join(outDir, 'post.wgsl'), postWgsl);
writeFileSync(join(outDir, 'post-tiles.wgsl'), ctx.window.EngineShaderChunks.webgpuPost.createTileVelocityWGSL());
writeFileSync(join(outDir, 'blit.wgsl'), blitWgsl);
writeFileSync(join(outDir, 'blit-upscale.wgsl'), ctx.window.EngineShaderChunks.webgpuBlit.createBlitWGSL({upscale:true}));
writeFileSync(join(outDir, 'mipmap.wgsl'), mipmapWgsl);
writeFileSync(join(outDir, 'exposure-meter.wgsl'), createExposureMeterWGSL());
// Standalone shared DOF modules only; not ordinary native graph passes.
for (const [file, factory] of [
  ['dof_prefilter.wgsl', 'createRayDofLayerPrefilterWGSL'],
  ['dof_reduce.wgsl', 'createRayDofReduceWGSL'],
  ['dof_gather.wgsl', 'createRayDofBinnedGatherWGSL'],
  ['dof_disc_gather.wgsl', 'createRayDofDiscGatherWGSL'],
  ['dof_area_gather.wgsl', 'createRayDofAreaGatherWGSL'],
  ['dof_coherent_prefilter.wgsl', 'createRayDofCoherentPrefilterWGSL'],
  ['dof_coherent_reduce.wgsl', 'createRayDofCoherentReduceWGSL'],
  ['dof_coherent_gather.wgsl', 'createRayDofCoherentGatherWGSL'],
  ['dof_split_gather.wgsl', 'createRayDofSplitGatherWGSL'],
  ['dof_split_coarse_gather.wgsl', 'createRayDofSplitCoarseGatherWGSL'],
  ['dof_split_reconstruct.wgsl', 'createRayDofSplitReconstructWGSL'],
  ['dof_composite.wgsl', 'createRayDofCompositeWGSL'],
  ['dof_reactive_seed.wgsl', 'createRayDofReactiveSeedWGSL'],
]) {
  writeFileSync(join(outDir, file), ray[factory]());
}
for (const axis of ['horizontal', 'vertical']) {
  writeFileSync(join(outDir, `dof_reactive_${axis}.wgsl`), ray.createRayDofReactiveDilateWGSL(axis));
}

const sceneAbi = deriveSceneAbi(rayWgsl);
// Same optional source-radiance and resolved-optics stages as the browser.
// Export/validation only: native host dispatch is not activated by these files.
for (const [file, pass] of [
  ['dof_source_radiance.wgsl', 'outputRadiance'],
  ['dof_resolved_output.wgsl', 'outputResolved'],
  ['dof_reactive_output.wgsl', 'outputResolvedReactive'],
  ['dof_focus_metadata.wgsl', 'focusMetadata'],
]) {
  writeFileSync(join(outDir, file), manifest.buildRayPassWGSL(ray, pass, {
    maxSpheres: 32, worldGeometry: true, primaryWater: true, globalRelief: false, cloudTransport: false,
  }));
}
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
    stages: params => params.primarySolarQueries
      ? (params.localShadowQueries ? ctx.window.EngineDirectQueryComposer.getClearStageCatalog()
        : ctx.window.EngineDirectQueryComposer.getStageCatalog())
      : params.primarySkyQueries ? ctx.window.EngineDirectSkyQueryBuilder.getStageCatalog()
      : params.localShadowQueries ? ctx.window.EngineDirectShadowQueryBuilder.getStageCatalog() : manifest.DIRECT_TRANSPORT_STAGES,
    build: (params = DEFAULT_PARAMS) => {
      const graph=manifest.buildDirectTransportWGSL(ray, { ...params });
      if(params.primarySolarQueries)return params.localShadowQueries
        ? ctx.window.EngineDirectQueryComposer.composeOptimizedClearDirectTransport(graph)
        : ctx.window.EngineDirectQueryComposer.composeSkySolarTransport(graph);
      if(params.primarySkyQueries)return ctx.window.EngineDirectSkyQueryBuilder.createSkyQueryDirectTransport(graph);
      return params.localShadowQueries?ctx.window.EngineDirectShadowQueryBuilder.createShadowQueryDirectTransport(graph):graph;
    },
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
  'outputRadiance', 'outputResolved', 'focusMetadata',
]);

const SAFE_STAGE_FILE = /^(?:(direct|glass|specular|glossy)-(prepare|center|rays|expand|lighting|sky-lighting|solar-visibility|solar-lighting|compose)|direct-shadow-(prepare|body|character|reduce)|direct-sun-shadow-(prepare|body|character)|direct-sky-(view-body|sun-prepare|sun-body|resolve)|direct-solar-air-(prepare|body))\.wgsl$/;

function resolveContractParams(contract, params = DEFAULT_PARAMS) {
  if (contract.id === 'direct') {
    const resolved = { ...params,
      ...(localShadowQueryExport==='1'&&primarySkyQueryExport!=='1'&&params.primaryWater===false?{localShadowQueries:true}:{}),
      proPrimarySkyMiss: params.worldGeometry === true && params.cooperativeAtmosphere !== true };
    if (primarySkyQueryExport === '1' && resolved.worldGeometry === true && resolved.primaryWater === false
        && resolved.cloudTransport === false && resolved.cooperativeAtmosphere !== true && resolved.proPrimarySkyMiss === true)
      {
        resolved.primarySkyQueries = true;
        if (primarySolarQueryExport === '1') {
          resolved.primarySolarQueries = true;
          if (localShadowQueryExport === '1') resolved.localShadowQueries = true;
        }
      }
    return resolved;
  }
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

const graphRecords = [];
function buildRuntimeTransport(contract,params){
  const graph=contract.build(params);
  return secondaryOriginExport==='1'
    ?applySecondaryTransportOrigins(graph,ctx.window.EngineWgslModuleSelector):graph;
}
for (const contract of STAGE_CONTRACTS) {
  const params = resolveContractParams(contract, DEFAULT_PARAMS);
  const stages = resolveContractStages(contract, params);
  const graph = buildRuntimeTransport(contract,params);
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

const profileRecords = [];
const profileSourceFiles = [];
for (const profile of EXPORT_PROFILES) {
  const profileDir = join(outDir, PROFILE_SUBDIR, profile.id);
  mkdirSync(profileDir, { recursive: true });
  const params = hostSourceParams(profile.params);
  const filePrefix = `${PROFILE_SUBDIR}/${profile.id}`;
  const traceRel = `${filePrefix}/ray-trace.wgsl`;
  // Compute-only: keep shared Y convention (no legacy monolithic fragment flip).
  writeWgsl(join(outDir, traceRel), manifest.buildRayPassWGSL(ray, 'trace', params));
  profileSourceFiles.push(traceRel);

  const graphs = [];
  for (const contract of STAGE_CONTRACTS) {
    const graphParams = resolveContractParams(contract, params);
    const stageList = resolveContractStages(contract, graphParams);
    const graph = buildRuntimeTransport(contract,graphParams);
    writeStageGraphFiles(graph, stageList, profileDir, `${profile.id}/${contract.id}`);
    const stages = stageRecords(stageList, graph, filePrefix);
    for (const stage of stages) profileSourceFiles.push(stage.file);
    graphs.push({
      id: contract.id,
      ...(contract.id === 'direct' ? { params: graphParams } : {}),
      entryPoint: graph.manifest.entryPoint,
      bytesPerPixel: graph.manifest.bytesPerPixel,
      stageOrder: Array.from(graph.manifest.stageOrder),
      stages,
      manifest: graph.manifest,
      ...(graph.manifest.directionalQueries ? {queryDispatchRules:ctx.window.EngineDirectQueryComposer.getQueryDispatchRules(graph.manifest)} : {}),
      ...(graph.manifest.directionalQueries ? {queryDemandRules:ctx.window.EngineDirectQueryComposer.getQueryDemandRules(graph.manifest)} : {}),
    });
    if (profile.id === 'lab' && contract.id === 'specular') {
      // A separate source bank; native admission must certify a permanently
      // dry SceneBuffers owner, not merely an absent primary-water surface.
      const dryParams = { ...graphParams, dryWaterSource: true };
      const dry = manifest.buildSpecularTransportWGSL(ray, dryParams);
      const directory = 'android-dry-specular';
      const dryDir = join(profileDir, directory);
      const dryPrefix = `${filePrefix}/${directory}`;
      mkdirSync(dryDir, { recursive: true });
      writeStageGraphFiles(dry, stageList, dryDir, 'lab/android-dry-specular');
      const dryStages = stageRecords(stageList, dry, dryPrefix);
      profileSourceFiles.push(...dryStages.map(stage => stage.file));
      graphs.push({
        id: 'specular-dry-source',
        params: dryParams,
        entryPoint: dry.manifest.entryPoint,
        bytesPerPixel: dry.manifest.bytesPerPixel,
        stageOrder: Array.from(dry.manifest.stageOrder),
        stages: dryStages,
        manifest: dry.manifest,
      });
      const compact = compactDrySpecular(dry, { params: dryParams,
        builder: ctx.window.EngineSpecularTransportBuilder });
      const compactDir = join(profileDir, 'android-dry-compact');
      const compactPrefix = `${filePrefix}/android-dry-compact`;
      mkdirSync(compactDir, { recursive: true });
      writeStageGraphFiles(compact, stageList, compactDir, 'lab/android-dry-compact');
      const compactStages = stageRecords(stageList, compact, compactPrefix);
      profileSourceFiles.push(...compactStages.map(stage => stage.file));
      graphs.push({
        id: 'specular-dry-compact', params: dryParams, dryCompactBase: true,
        entryPoint: compact.manifest.entryPoint,
        bytesPerPixel: compact.manifest.bytesPerPixel,
        stageOrder: Array.from(compact.manifest.stageOrder),
        stages: compactStages, manifest: compact.manifest,
      });
      const splitParams = { ...dryParams, specularStorage: 'split-color-v1' };
      const splitColor = manifest.buildSpecularTransportWGSL(ray, splitParams);
      const splitDir = join(profileDir, 'split-color');
      const splitPrefix = `${filePrefix}/split-color`;
      mkdirSync(splitDir, { recursive: true });
      writeStageGraphFiles(splitColor, stageList, splitDir, 'lab/split-color');
      const splitStages = stageRecords(stageList, splitColor, splitPrefix);
      profileSourceFiles.push(...splitStages.map(stage => stage.file));
      graphs.push({
        id: 'specular-split-color', params: splitParams,
        layoutKind: splitColor.manifest.layoutKind, specularStorage: splitColor.manifest.specularStorage,
        fixedBindingBytes: splitColor.manifest.fixedBindingBytes, capacity: splitColor.manifest.capacity,
        banks: splitColor.manifest.banks, stageOwnership: splitColor.manifest.stageOwnership,
        entryPoint: splitColor.manifest.entryPoint,
        stageOrder: Array.from(splitColor.manifest.stageOrder),
        stages: splitStages, manifest: splitColor.manifest,
      });
    }
  }

  const passes = PROFILE_ATOMIC_PASS_IDS.map((passId) => {
    const entryPoint = atomicPassEntryPoint(passId);
    const file = `${filePrefix}/ray-${passId}.wgsl`;
    let code = manifest.buildRayPassWGSL(ray, passId, params);
    if (passId === 'atmosphere' && params.worldGeometry === true && params.globalRelief === true
        && params.primaryWater === false && params.cloudTransport !== true && params.cooperativeAtmosphere !== true) {
      code = ctx.window.EngineAtmosphereQueryBudget.build(code, ctx.window.EngineAtmosphereQueryBudget.DEFAULT_ERROR);
      code = ctx.window.EngineWgslModuleSelector.selectStageModuleSource(code, entryPoint);
    }
    writeWgsl(join(outDir, file), code);
    profileSourceFiles.push(file);
    return { id: passId, file, entryPoint };
  });

  profileRecords.push({
    id: profile.id,
    params,
    traceFile: traceRel,
    graphs,
    passes,
  });
}

// Auxiliary optical outputs are not part of the default graph pass order.
for (const passId of ['outputRadiance', 'outputResolved', 'focusMetadata']) {
  writeWgsl(join(outDir, `ray-${passId}.wgsl`), manifest.buildRayPassWGSL(ray, passId, { maxSpheres: MAX_SPHERES }));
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
  + [{id: 'full', params: DEFAULT_PARAMS}, ...EXPORT_PROFILES].map(({id, params}) =>
    `    (${JSON.stringify(id)}, ${params.worldGeometry}, ${params.primaryWater}, ${params.lineLighting}),`).join('\n')
  + '\n];\n'
  + 'pub const GLOBAL_RELIEF_CAPABILITIES: &[(&str, bool)] = &[\n'
  + [{id: 'full', params: DEFAULT_PARAMS}, ...EXPORT_PROFILES].map(({id, params}) =>
    `    (${JSON.stringify(id)}, ${params.globalRelief === true}),`).join('\n')
  + '\n];\n'
  + 'pub const ORBITAL_GEOMETRY_CAPABILITIES: &[(&str, bool)] = &[\n'
  + [{id: 'full', params: DEFAULT_PARAMS}, ...EXPORT_PROFILES].map(({id, params}) =>
    `    (${JSON.stringify(id)}, ${orbitalGeometryCapability(params)}),`).join('\n')
  + '\n];\n');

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
    `${p.id}:` + p.graphs.map((g) => `${g.id}@${g.fixedBindingBytes !== undefined ? `fixed${g.fixedBindingBytes}` : g.bytesPerPixel}B`).join('+')).join(', '),
);

/**
 * Assembles browser WGSL shader chunks into static .wgsl files for the native host.
 * Uses the same ray-pass-manifest as the web build, including tiled continuation graphs.
 *
 * Options:
 *   --out-dir <path> | --out-dir=<path>
 *     Write generated outputs under <path> (tests use a temp dir; default is
 *     native/shaders/generated). Never implied by CWD alone.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { registerWaterSecondaryGeometry } from '../../shaders/webgpu/water-secondary-registration.mjs';
import { deriveSceneAbi, emitSceneAbiRust } from './scene-abi.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const nativeDir = join(__dirname, '..');
const root = join(nativeDir, '..');
const MAX_SPHERES = 32;
const SCENE_FORMAT = 'rgba8unorm';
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
    id: 'world-water',
    params: Object.freeze({
      maxSpheres: MAX_SPHERES,
      worldGeometry: true,
      primaryWater: true,
      lineLighting: false,
    }),
  }),
]);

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
registerWaterSecondaryGeometry(ctx.window);
vm.createContext(ctx);

function load(rel) {
  const code = readFileSync(join(root, rel), 'utf8');
  vm.runInContext(code, ctx, { filename: rel });
}

load('shaders/webgpu/post.js');

const rayFiles = [
  'engine/water/wave-model.js',
  'shaders/webgpu/ray-header.js',
  'shaders/webgpu/ray-motion.js',
  'shaders/webgpu/ray-intersections.js',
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

// Shared continuation / tile / lighting builders (browser load order).
const transportModules = [
  'shaders/webgpu/ray-glass-transport-builder.js',
  'shaders/webgpu/ray-lighting-stage-builder.js',
  'shaders/webgpu/ray-glass-tile.js',
  'shaders/webgpu/ray-specular-transport-builder.js',
  'shaders/webgpu/ray-direct-transport-builder.js',
  'shaders/webgpu/ray-glossy-transport-builder.js',
];
for (const file of transportModules) load(file);
load('shaders/webgpu/ray-pass-manifest.js');
load('rhi/webgpu-pro-pipelines.js');

const ray = ctx.window.EngineShaderChunks.webgpuRay;
const manifest = ctx.window.EngineRayPassManifest;
if (!ray?.createRayHeaderWGSL || !manifest?.buildRayPassWGSL) {
  throw new Error('Failed to load webgpu ray shader chunks or pass manifest');
}
if (!manifest.buildDirectTransportWGSL || !manifest.buildGlassTransportWGSL
  || !manifest.buildSpecularTransportWGSL || !manifest.buildGlossyTransportWGSL) {
  throw new Error('Failed to load shared tiled transport builders');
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
const blitWgsl = readFileSync(join(nativeDir, 'shaders/native-blit.wgsl'), 'utf8');

writeWgsl(join(outDir, 'ray.wgsl'), rayWgsl, true);
writeFileSync(join(outDir, 'liquid-interface.wgsl'), ray.createRayLiquidWGSL());
writeFileSync(join(outDir, 'post.wgsl'), postWgsl);
writeFileSync(join(outDir, 'post-tiles.wgsl'), ctx.window.EngineShaderChunks.webgpuPost.createTileVelocityWGSL());
writeFileSync(join(outDir, 'blit.wgsl'), blitWgsl);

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
    build: () => manifest.buildDirectTransportWGSL(ray, { ...DEFAULT_PARAMS }),
  },
  {
    id: 'glass',
    stages: manifest.GLASS_TRANSPORT_STAGES,
    build: () => manifest.buildGlassTransportWGSL(ray, { ...DEFAULT_PARAMS }),
  },
  {
    id: 'specular',
    stages: manifest.SPECULAR_TRANSPORT_STAGES,
    build: () => manifest.buildSpecularTransportWGSL(ray, { ...DEFAULT_PARAMS }),
  },
  {
    id: 'glossy',
    stages: manifest.GLOSSY_TRANSPORT_STAGES,
    build: () => manifest.buildGlossyTransportWGSL(ray, { ...DEFAULT_PARAMS }),
  },
];

const SAFE_STAGE_FILE = /^(direct|glass|specular|glossy)-(prepare|center|rays|expand|lighting|solar-visibility|solar-lighting|compose)\.wgsl$/;

const graphRecords = [];
for (const contract of STAGE_CONTRACTS) {
  const graph = contract.build();
  if (!graph?.files || !graph?.manifest?.entryPoint) {
    throw new Error(`Staged transport graph missing for ${contract.id}`);
  }
  const expectedFiles = contract.stages.map((stage) => stage.file);
  for (const fileName of expectedFiles) {
    if (!SAFE_STAGE_FILE.test(fileName)) {
      throw new Error(`Invalid staged filename: ${fileName}`);
    }
    const source = graph.files[fileName];
    if (typeof source !== 'string' || !source) {
      throw new Error(`Missing staged WGSL ${contract.id}/${fileName}`);
    }
    writeWgsl(join(stagedDir, fileName), source);
  }
  for (const fileName of Object.keys(graph.files)) {
    if (!expectedFiles.includes(fileName)) {
      throw new Error(`Unexpected staged file for ${contract.id}: ${fileName}`);
    }
  }
  graphRecords.push({
    id: contract.id,
    entryPoint: graph.manifest.entryPoint,
    bytesPerPixel: graph.manifest.bytesPerPixel,
    stageOrder: Array.from(graph.manifest.stageOrder),
    stages: contract.stages.map((stage) => ({
      id: stage.id,
      file: `${STAGED_SUBDIR}/${stage.file}`,
      entryPoint: graph.manifest.entryPoint,
      readonly: !!stage.readonly,
      ...(stage.workgroupsZ != null ? { workgroupsZ: stage.workgroupsZ } : {}),
    })),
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
for (const profile of NATIVE_PROFILES) {
  const profileDir = join(outDir, PROFILE_SUBDIR, profile.id);
  mkdirSync(profileDir, { recursive: true });
  const params = { ...profile.params };
  const traceRel = `${PROFILE_SUBDIR}/${profile.id}/ray-trace.wgsl`;
  // Compute-only: keep shared Y convention (no legacy monolithic fragment flip).
  writeWgsl(join(outDir, traceRel), manifest.buildRayPassWGSL(ray, 'trace', params));
  profileSourceFiles.push(traceRel);

  const graph = manifest.buildDirectTransportWGSL(ray, params);
  if (!graph?.files || !graph?.manifest?.entryPoint) {
    throw new Error(`Profile Direct graph missing for ${profile.id}`);
  }
  const expectedFiles = manifest.DIRECT_TRANSPORT_STAGES.map((stage) => stage.file);
  for (const fileName of expectedFiles) {
    if (!SAFE_STAGE_FILE.test(fileName)) {
      throw new Error(`Invalid profile staged filename: ${fileName}`);
    }
    const source = graph.files[fileName];
    if (typeof source !== 'string' || !source) {
      throw new Error(`Missing profile WGSL ${profile.id}/${fileName}`);
    }
    writeWgsl(join(profileDir, fileName), source);
  }
  for (const fileName of Object.keys(graph.files)) {
    if (!expectedFiles.includes(fileName)) {
      throw new Error(`Unexpected profile file for ${profile.id}: ${fileName}`);
    }
  }
  const stages = manifest.DIRECT_TRANSPORT_STAGES.map((stage) => {
    const file = `${PROFILE_SUBDIR}/${profile.id}/${stage.file}`;
    profileSourceFiles.push(file);
    return {
      id: stage.id,
      file,
      entryPoint: graph.manifest.entryPoint,
      readonly: !!stage.readonly,
      ...(stage.workgroupsZ != null ? { workgroupsZ: stage.workgroupsZ } : {}),
    };
  });
  profileRecords.push({
    id: profile.id,
    params,
    traceFile: traceRel,
    graphs: [{
      id: 'direct',
      entryPoint: graph.manifest.entryPoint,
      bytesPerPixel: graph.manifest.bytesPerPixel,
      stageOrder: Array.from(graph.manifest.stageOrder),
      stages,
      manifest: graph.manifest,
    }],
  });
}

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
  + '\n];\n');

console.log(`Wrote shaders to ${outDir}`);
console.log(`Wrote staged transports to ${stagedDir}`);
console.log(`Wrote native profiles to ${join(outDir, PROFILE_SUBDIR)}`);
console.log('Ray passes:', manifest.listRayPasses().map((p) => `${p.id}(${p.status})`).join(', '));
console.log(
  'Staged graphs:',
  graphRecords.map((g) => `${g.id}:${g.stages.length}@${g.bytesPerPixel}B`).join(', '),
);
console.log(
  'Native profiles:',
  profileRecords.map((p) => `${p.id}:${p.graphs[0].bytesPerPixel}B`).join(', '),
);

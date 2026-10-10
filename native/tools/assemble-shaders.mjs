/**
 * Assembles browser WGSL shader chunks into static .wgsl files for the native host.
 * Uses the same ray-pass-manifest as the web build.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { registerWaterSecondaryGeometry } from '../../shaders/webgpu/water-secondary-registration.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const nativeDir = join(__dirname, '..');
const root = join(nativeDir, '..');
const outDir = process.argv[2] ? resolve(process.argv[2]) : join(nativeDir, 'shaders', 'generated');
const MAX_SPHERES = 32;
const SCENE_FORMAT = 'rgba8unorm';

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
load('shaders/webgpu/ray-pass-manifest.js');

const ray = ctx.window.EngineShaderChunks.webgpuRay;
const manifest = ctx.window.EngineRayPassManifest;
if (!ray?.createRayHeaderWGSL || !manifest?.buildRayPassWGSL) {
  throw new Error('Failed to load webgpu ray shader chunks or pass manifest');
}

const rayWgsl = manifest.buildRayPassWGSL(ray, 'monolithic', { maxSpheres: MAX_SPHERES });
const postWgsl = ctx.window.EngineShaderChunks.webgpuPost.createPostWGSL(SCENE_FORMAT);
const blitWgsl = readFileSync(join(nativeDir, 'shaders/native-blit.wgsl'), 'utf8');

mkdirSync(outDir, { recursive: true });

// Native wgpu (Vulkan/DX12): fragment coord Y origin differs from browser WebGPU canvas.
const nativeRayWgsl = rayWgsl.replace(
  '  baseUv.y = -baseUv.y;\n',
  '  // native: skip browser canvas Y flip\n',
);

writeFileSync(join(outDir, 'ray.wgsl'), nativeRayWgsl);
writeFileSync(join(outDir, 'liquid-interface.wgsl'), ray.createRayLiquidWGSL());
writeFileSync(join(outDir, 'post.wgsl'), postWgsl);
writeFileSync(join(outDir, 'blit.wgsl'), blitWgsl);

for (const passId of manifest.PRO_RENDER_PASS_ORDER) {
  const passWgsl = manifest.buildRayPassWGSL(ray, passId, { maxSpheres: MAX_SPHERES });
  const nativePassWgsl = passWgsl.replace(
    '  baseUv.y = -baseUv.y;\n',
    '  // native: skip browser canvas Y flip\n',
  );
  writeFileSync(join(outDir, `ray-${passId}.wgsl`), nativePassWgsl);
}

console.log(`Wrote shaders to ${outDir}`);
// Only complete modules used by native pipelines, not standalone helper chunks.
writeFileSync(join(outDir, 'validation-modules.txt'), [
  'ray.wgsl', 'post.wgsl', 'blit.wgsl',
  ...manifest.PRO_RENDER_PASS_ORDER.map((id) => `ray-${id}.wgsl`),
].join('\n') + '\n');
console.log('Ray passes:', manifest.listRayPasses().map((p) => `${p.id}(${p.status})`).join(', '));

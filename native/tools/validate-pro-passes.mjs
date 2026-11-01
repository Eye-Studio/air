/**
 * Validates Pro Render WGSL passes assemble without missing chunks.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { registerWaterSecondaryGeometry } from '../../shaders/webgpu/water-secondary-registration.mjs';
import { registerOverviewReliefSource } from '../../shaders/webgpu/overview-relief-registration.mjs';
import { registerSinglePointReliefSource } from '../../shaders/webgpu/single-point-relief-registration.mjs';
import { registerPointPairReliefSource } from '../../shaders/webgpu/point-pair-relief-registration.mjs';
import { registerPlanetMeshBodyAdapter } from '../../shaders/webgpu/planet-mesh-body-adapter.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..', '..');

const ctx = { window: { EngineShaderChunks: {}, EngineRayPassManifest: null } };
registerWaterSecondaryGeometry(ctx.window);
registerOverviewReliefSource(ctx.window);
registerSinglePointReliefSource(ctx.window);
registerPointPairReliefSource(ctx.window);
registerPlanetMeshBodyAdapter(ctx.window);
vm.createContext(ctx);

function load(rel) {
  vm.runInContext(readFileSync(join(root, rel), 'utf8'), ctx, { filename: rel });
}

const rayFiles = [
  'engine/water/wave-model.js',
  'shaders/webgpu/ray-header.js',
  'shaders/webgpu/ray-motion.js',
  'shaders/webgpu/ray-intersections.js',
  'shaders/webgpu/global-relief.js',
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
  'shaders/webgpu/wgsl-module-selector.js',
  'shaders/webgpu/ray-glass-transport-builder.js',
  'shaders/webgpu/ray-pass-manifest.js',
];

for (const file of rayFiles) load(file);

const ray = ctx.window.EngineShaderChunks.webgpuRay;
const manifest = ctx.window.EngineRayPassManifest;
const MAX_SPHERES = 32;

const IGNORE_CALLS = new Set([
  'if', 'for', 'while', 'switch', 'return', 'fn', 'let', 'var', 'const', 'break', 'continue',
  'select', 'discard', 'textureLoad', 'textureStore', 'textureDimensions', 'textureGather',
  'normalize', 'dot', 'cross', 'reflect', 'refract', 'mix', 'clamp', 'min', 'max', 'abs',
  'acos', 'asin', 'atan', 'atan2', 'cos', 'sin', 'tan', 'pow', 'exp', 'log', 'log2', 'sqrt',
  'floor', 'ceil', 'fract', 'round', 'trunc', 'sign', 'step', 'smoothstep', 'f32', 'i32', 'u32',
  'vec2f', 'vec3f', 'vec4f', 'vec2i', 'vec3i', 'vec4i', 'vec2u', 'vec3u', 'vec4u', 'mat3x3f',
  'mat4x4f', 'mat2x3f', 'Hit', 'LineLightPrim', 'radians', 'degrees', 'length', 'distance', 'faceForward',
  'all', 'any', 'bitcast', 'array', 'atomic', 'workgroupBarrier', 'storageBarrier',
  'textureBarrier', 'dpdx', 'dpdy', 'fma', 'inverseSqrt', 'modf', 'saturate',
  'textureSampleLevel', 'textureSample', 'textureSampleGrad', 'binding', 'builtin', 'group', 'location',
  'workgroup_size', 'OrbitalTubeFrame',
  'arrayLength', 'exp2', 'ldexp',
]);

function findUnresolvedCalls(wgsl) {
  wgsl = wgsl.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\r\n]*/g, '');
  const defined = new Set();
  for (const match of wgsl.matchAll(/\bfn\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
    defined.add(match[1]);
  }
  for (const match of wgsl.matchAll(/\bstruct\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/g)) {
    defined.add(match[1]);
  }
  const unresolved = new Set();
  for (const match of wgsl.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
    const name = match[1];
    if (IGNORE_CALLS.has(name) || defined.has(name)) continue;
    unresolved.add(name);
  }
  return [...unresolved].sort();
}

let failed = false;
for (const passId of ['monolithic', ...manifest.PRO_RENDER_PASS_ORDER]) {
  const wgsl = manifest.buildRayPassWGSL(ray, passId, { maxSpheres: MAX_SPHERES });
  const unresolved = findUnresolvedCalls(wgsl);
  console.log(`${passId}: ${wgsl.length} chars, entry=${JSON.stringify(manifest.PASSES[passId].entryPoints)}`);
  if (unresolved.length > 0) {
    failed = true;
    console.error(`  unresolved calls: ${unresolved.join(', ')}`);
  }
}

if (failed) {
  process.exit(1);
}
console.log('OK — all passes assembled');

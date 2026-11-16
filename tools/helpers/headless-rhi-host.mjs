import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { resolve, dirname, relative, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { transformSync } from 'esbuild';

const defaultRoot = fileURLToPath(new URL('../../', import.meta.url));
const registrations = new Set(`EngineRigidPro EngineLocalFog EngineLateRasterAtmosphere EngineAtmosphereShadowMap EngineAtmosphereSolarHistory
EngineStaticSunShadow EngineForestCharacterLighting EngineForestGrass EngineSunLensTransmission
EngineSkyIndirect EnginePointSkyIndirect EngineIndirectContinuation EngineReliefPreparationLease
EngineReliefSourceCapability EngineInitialReliefPublication EngineAerialFieldPolicy EngineAdaptiveAerial
EngineIndirectTechniqueDemand EngineHDRPairStats EngineRocketPlume EngineExposureMeter EngineWebGPUDof EngineCameraSolarMetadata
EngineOpticalCharacterInputs EngineOpticalView EngineOpticalFrameInput EngineWebGPUApertureIntegration
EngineApertureSamples EngineDofHistory EnginePrimaryGlassDemand EngineProgressiveCore
EngineTransmissionPreparation EngineTransmissionDemandObserver EngineAtmosphereSkyBoundary
EngineLocalEmitterAbsence EngineLocalEmitterVariantOwner EngineLocalEmitterFrame EnginePrimarySkyView`.split(/\s+/));

const prelude = [
  'engine/settings-registry.js', 'engine/character/math.js', 'engine/character/ray-lod.js',
  'engine/water/wave-model.js', 'engine/terrain/gpu-packet.js', 'engine/water/gpu-packet.js',
  'shaders/webgpu/global-relief.js', 'shaders/webgpu/wgsl-module-selector.js',
];
const rhiFiles = [
  'shaders/webgpu/post.js', 'shaders/webgpu/blit.js', 'shaders/webgpu/glass-liquid-view.js',
  'shaders/webgpu.js', 'rhi/utils.js', 'rhi/character-debug.js',
  'shaders/webgpu/character.js', 'shaders/webgpu/character-shadow-refit.js',
  'rhi/mapped-upload-pool.js', 'rhi/character-pass.js', 'shaders/webgpu/mipmap.js',
  'rhi/webgpu-textures.js', 'rhi/webgpu-scene-buffers.js', 'rhi/webgpu-pipelines.js',
  'engine/render/reflection-demand.js', 'engine/render/character-shadow-backend.js',
  'rhi/webgpu-pipeline-cache.js', 'rhi/webgpu-device-session.js',
  'rhi/webgpu-pro-pipelines.js', 'rhi/webgpu-aerial-field.js', 'rhi/webgpu-aerial-comparison.js', 'rhi/glass-transport-plan.js',
  'rhi/webgpu-glass-transport.js', 'rhi/webgpu-uniforms.js', 'rhi/webgpu-frame-targets.js',
  'rhi/frame-demand.js', 'engine/render/primary-hit-stats.js',
  'rhi/webgpu-primary-readback.js', 'rhi/webgpu.js',
];

function object(value, name) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw TypeError(`${name} must be an object`);
}

/** Load real renderer factories only. No adapter request, DOM, frame loop or GPU work.
 * globals supplies Dawn constants and host services to BOTH ESM and IIFE code.
 * sourceRoot is a complete checkout; no missing source falls back to this checkout.
 */
export async function loadHeadlessRhiHost({ gpu, globals = {}, sourceRoot = defaultRoot, extraIifeFiles = [], beforeRendererLoad, beforePipelineFactoryLoad } = {}) {
  if(beforeRendererLoad!==undefined&&typeof beforeRendererLoad!=='function')throw TypeError('Synchronous beforeRendererLoad hook required');
  if(beforePipelineFactoryLoad!==undefined&&typeof beforePipelineFactoryLoad!=='function')throw TypeError('Synchronous beforePipelineFactoryLoad hook required');
  object(gpu, 'gpu');
  if (typeof gpu.requestAdapter !== 'function' || typeof gpu.getPreferredCanvasFormat !== 'function') {
    throw TypeError('gpu requires requestAdapter and getPreferredCanvasFormat');
  }
  object(globals, 'globals');
  for (const key of ['window', 'globalThis', 'global', 'self', 'navigator', 'document']) {
    if (key in globals) throw TypeError(`globals.${key} is host-owned or unsupported`);
  }
  if (typeof sourceRoot !== 'string' || !sourceRoot) throw TypeError('sourceRoot must be a checkout path');
  const root = realpathSync(resolve(sourceRoot));
  const records = new Map();
  const hash = source => createHash('sha256').update(source).digest('hex');
  function pathFor(file) {
    const path = realpathSync(resolve(root, file));
    const rel = relative(root, path);
    if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\') || isAbsolute(rel)) {
      throw Error(`Source escapes sourceRoot: ${file}`);
    }
    return path;
  }
  function read(file, kind) {
    const path = pathFor(file);
    const source = readFileSync(path, 'utf8');
    const sha256 = hash(source);
    const previous = records.get(path);
    if (previous && previous.sha256 !== sha256) throw Error(`Source changed during host load: ${path}`);
    records.set(path, Object.freeze({ path, relativePath: relative(root, path).replaceAll('\\', '/'), sha256, kind }));
    return { path, source };
  }
  // Frame packets and Dawn mapped ranges cross the VM boundary. Preserve their
  // binary-data brands for production instanceof checks, without global mutation.
  const context = vm.createContext({ ArrayBuffer, SharedArrayBuffer, DataView,
    Float32Array, Float64Array, Int8Array, Uint8Array, Uint8ClampedArray,
    Int16Array, Uint16Array, Int32Array, Uint32Array, BigInt64Array, BigUint64Array,
    console, performance, structuredClone, setTimeout, clearTimeout,
    setInterval, clearInterval, queueMicrotask, URL, URLSearchParams, AbortController,
    AbortSignal, TextEncoder, TextDecoder, ...globals, navigator: { gpu } });
  // A single global object preserves browser global/window identity without a DOM.
  vm.runInContext('globalThis.window = globalThis; globalThis.self = globalThis;', context);
  const window = context.window;
  const modules = new Map();
  function evaluateModule(file, suppliedSource) {
    const { path, source } = suppliedSource === undefined ? read(file, 'esm') : { path: pathFor(file), source: suppliedSource };
    if (modules.has(path)) return modules.get(path).exports;
    const module = { exports: {} };
    modules.set(path, module);
    // In-memory syntax conversion, not a renderer build or shader compilation.
    const compiled = transformSync(source, { format: 'cjs', platform: 'neutral', target: 'es2022',
      sourcefile: path, sourcemap: 'inline' }).code;
    const require = specifier => {
      if (!specifier.startsWith('.')) throw Error(`Non-relative host dependency: ${specifier} in ${path}`);
      return evaluateModule(resolve(dirname(path), specifier));
    };
    const execute = vm.runInContext(`(function(require,module,exports){\n${compiled}\n})`, context, { filename: path });
    execute(require, module, module.exports);
    return module.exports;
  }
  const manifest = read('env/browser/modules.mjs', 'registration-source');
  const statements = [...manifest.source.matchAll(/window\.(Engine\w+)\s*=\s*[\s\S]*?;/g)]
    .filter(match => registrations.has(match[1])).map(match => match[0]);
  statements.push(...[...manifest.source.matchAll(/^register\w+\(window\);/gm)].map(match => match[0]));
  const body = statements.join('\n');
  const imports = [...manifest.source.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"];?/g)]
    .filter(match => match[1].split(',').some(binding => {
      const name = binding.trim().split(/\s+as\s+/).at(-1);
      return new RegExp(`\\b${name}\\b`).test(body);
    }));
  for (const match of imports) {
    if (!/^\.\.\/\.\.\/(rhi|shaders\/webgpu|engine\/(render|terrain))\//.test(match[2])) {
      throw Error(`Unsupported browser/app registration dependency: ${match[2]}`);
    }
  }
  const registrationSource = imports.map(match => match[0]).join('\n') + '\n' + body;
  evaluateModule('env/browser/modules.mjs', registrationSource);
  // These small adapters register renderer factories, not the browser app.
  evaluateModule('env/browser/water-secondary.mjs');
  evaluateModule('env/browser/character-shadow-gpu.mjs');
  function iife(file) {
    const { path, source } = read(file, 'iife');
    vm.runInContext(source, context, { filename: path });
  }
  for (const file of prelude) iife(file);
  const shaderDirectory = pathFor('shaders/webgpu');
  const shaders = readdirSync(shaderDirectory).filter(name => name.startsWith('ray-') && name.endsWith('.js')
    && name !== 'ray-pass-manifest.js').sort();
  for (const file of [...shaders, 'ray-pass-manifest.js']) iife(`shaders/webgpu/${file}`);
  if (!Array.isArray(extraIifeFiles) || extraIifeFiles.some(file => typeof file !== 'string' || !file.startsWith('shaders/webgpu/')))
    throw TypeError('Extra IIFE files must be explicit shader modules');
  for (const file of extraIifeFiles) iife(file);
  for (const file of rhiFiles) {
    if(file==='rhi/webgpu-pro-pipelines.js'&&beforePipelineFactoryLoad){
      const result=beforePipelineFactoryLoad(window);
      if(result&&typeof result.then==='function')throw TypeError('beforePipelineFactoryLoad must be synchronous');
    }
    if(file==='rhi/webgpu.js'&&beforeRendererLoad){
      const result=beforeRendererLoad(window);
      if(result&&typeof result.then==='function')throw TypeError('beforeRendererLoad must be synchronous');
    }
    iife(file);
  }
  if (typeof window.EngineWebGPURHI?.createWebGPURHI !== 'function') throw Error('Production WebGPU RHI factory missing');
  const provenance = Object.freeze({ sourceRoot: root,
    ...(beforeRendererLoad||beforePipelineFactoryLoad?{qaHooks:Object.freeze({
      ...(beforeRendererLoad?{beforeRendererLoad:true}:{}),
      ...(beforePipelineFactoryLoad?{beforePipelineFactoryLoad:true}:{}),
    })}:{}),
    files: Object.freeze([...records.values()]),
    registration: Object.freeze({ path: manifest.path, generatedSha256: hash(registrationSource),
      statements: Object.freeze(statements) }),
    limitations: 'Registration only; no GPU, pipeline, frame, visual, performance or native/MetalFX acceptance.',
  });
  async function create(canvas, options = {}) {
    if (!canvas || typeof canvas.getContext !== 'function') throw TypeError('canvas requires getContext');
    object(options, 'options');
    for (const name of ['GPUBufferUsage', 'GPUTextureUsage', 'GPUShaderStage', 'GPUMapMode']) {
      const value=window[name];
      if(!value || !['object','function'].includes(typeof value) || Array.isArray(value))
        throw TypeError(`globals.${name} must be GPU constants`);
    }
    return window.EngineWebGPURHI.createWebGPURHI(canvas, options);
  }
  return Object.freeze({ window, context, create, provenance });
}

import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';

const sha256 = value => createHash('sha256').update(value).digest('hex');

// Capture production factory inputs. This device does NOT compile or validate WGSL.
export async function collectProShaders(sourceRoot, {
  worldGeometry = true, primaryTransmission = true, maxSpheres = 32,
} = {}) {
  if (typeof worldGeometry !== 'boolean' || typeof primaryTransmission !== 'boolean') {
    throw new TypeError('Scene capabilities must be boolean');
  }
  if (!Number.isSafeInteger(maxSpheres) || maxSpheres < 1) throw new TypeError('Invalid maxSpheres');
  const root = resolve(sourceRoot);
  const sources = {};
  const context = vm.createContext({ window: {}, GPUShaderStage: { COMPUTE: 4 },
    performance, console: { info() {} } });
  const load = relative => {
    const code = readFileSync(join(root, relative), 'utf8');
    sources[relative] = sha256(code);
    vm.runInContext(code, context, { filename: join(root, relative) });
  };
  for (const [relative, registration] of [
    ['shaders/webgpu/water-secondary-registration.mjs', 'registerWaterSecondaryGeometry'],
    ['shaders/webgpu/surface-wetness-registration.mjs', 'registerSurfaceWetness'],
  ]) {
    const file = join(root, relative);
    if (!existsSync(file)) continue;
    sources[relative] = sha256(readFileSync(file));
    (await import(pathToFileURL(file).href))[registration](context.window);
  }
  load('engine/ring.js');
  load('engine/water/wave-model.js');
  for (const file of readdirSync(join(root, 'shaders/webgpu')).filter(name =>
    /^ray-.*\.js$/.test(name) && name !== 'ray-pass-manifest.js').sort()) {
    load(`shaders/webgpu/${file}`);
  }
  load('shaders/webgpu/ray-pass-manifest.js');
  load('rhi/webgpu-pro-pipelines.js');
  const modules = [];
  const descriptors = [];
  const device = {
    createBindGroupLayout: descriptor => descriptor,
    createPipelineLayout: descriptor => descriptor,
    createShaderModule({ code, label }) {
      if (typeof code !== 'string' || !code.trim()) throw new Error(`Empty shader: ${label}`);
      const module = { code, label, getCompilationInfo: async () => ({ messages: [] }) };
      modules.push(module);
      return module;
    },
    async createComputePipelineAsync(descriptor) {
      descriptors.push(descriptor);
      return descriptor;
    },
  };
  const manifest = context.window.EngineRayPassManifest;
  const factory = await context.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device, {
    maxSpheres, worldGeometry, primaryTransmission, sceneBuffers: {}, sceneTextures: {},
  });
  try {
    for (const pass of new Set([...manifest.PRO_RENDER_CORE_ORDER,
      ...manifest.PRO_RENDER_REFLECTION_ORDER, ...manifest.PRO_RENDER_OPTIONAL_ORDER])) {
      if (pass === 'glass' && !primaryTransmission) continue;
      await factory.compilePass(pass);
    }
  } finally {
    await factory.stopCompilation?.();
  }
  if (!modules.length || modules.length !== descriptors.length) throw new Error('Incomplete shader capture');
  const labels = new Set();
  const shaders = descriptors.map(({ compute: { module, entryPoint }, layout }) => {
    if (!/^pro-[A-Za-z0-9_-]+$/.test(module.label) || labels.has(module.label)) {
      throw new Error(`Invalid or duplicate shader label: ${module.label}`);
    }
    labels.add(module.label);
    return { label: module.label, entryPoint, bindGroupLayouts: layout.bindGroupLayouts,
      code: module.code, sha256: sha256(module.code) };
  });
  return { sourceRoot: root, capabilities: { worldGeometry, primaryTransmission, maxSpheres },
    scope: 'Pro factory module capture only; no GPU, layout, compilation, image or performance validation. Excludes other factories and post/character/liquid pipelines.',
    sources, shaders };
}

export function writeProShaders(capture, outputDirectory) {
  const output = resolve(outputDirectory);
  // Fresh directory prevents stale modules from silently joining a validation run.
  mkdirSync(output);
  const shaders = capture.shaders.map(({ code, ...metadata }) => {
    const file = `${metadata.label}.wgsl`;
    writeFileSync(join(output, file), code, { flag: 'wx' });
    return { ...metadata, file, bytes: Buffer.byteLength(code) };
  });
  writeFileSync(join(output, 'manifest.json'), JSON.stringify({ ...capture, shaders }, null, 2), { flag: 'wx' });
  return shaders.length;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [root, output, ...flags] = process.argv.slice(2);
  if (!root || !output || flags.some(flag => !['--local-world', '--opaque-primary'].includes(flag))) {
    throw new Error('Usage: node tools/export-pro-shaders.mjs <source-root> <fresh-directory> [--local-world] [--opaque-primary]');
  }
  const capture = await collectProShaders(root, {
    worldGeometry: !flags.includes('--local-world'), primaryTransmission: !flags.includes('--opaque-primary'),
  });
  console.log(`Captured ${writeProShaders(capture, output)} Pro modules from ${capture.sourceRoot}; NOT validated`);
}

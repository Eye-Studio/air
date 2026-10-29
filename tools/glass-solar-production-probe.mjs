import { readFileSync, writeFileSync, realpathSync } from 'node:fs';
import { resolve, relative, isAbsolute } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';

const root = new URL('..', import.meta.url);
const hash = source => createHash('sha256').update(source).digest('hex');
export async function buildGlassSolarProductionProbe() {
  const world = readFileSync(new URL('engine/world.js', root), 'utf8');
  const maxSpheres = Number(world.match(/MAX_SPHERES:\s*(\d+)/)?.[1]);
  if (!Number.isSafeInteger(maxSpheres) || maxSpheres < 1) throw Error('World sphere capacity missing');
  const t = await loadRayTransport('glass');
  const params = { maxSpheres, primaryTransmission: true, primaryWater: false,
    worldGeometry: true, globalRelief: true, cloudTransport: false, lineLighting: true };
  const modules = [];
  for (const enabled of [false, true]) {
    const pipelines = [];
    const device = {
      limits: {},
      createBindGroupLayout: descriptor => structuredClone(descriptor),
      createPipelineLayout: descriptor => descriptor,
      createShaderModule: descriptor => ({ ...descriptor, getCompilationInfo: async () => ({ messages: [] }) }),
      createComputePipelineAsync: async descriptor => { pipelines.push(descriptor); return descriptor; },
    };
    vm.runInNewContext(readFileSync(new URL('rhi/webgpu-pro-pipelines.js', root), 'utf8'),
      { window: t.window, GPUShaderStage: { COMPUTE: 4 }, performance, console: { info() {} } });
    const owner = await t.window.EngineWebGPUProPipelines.createWebGPUProRenderPipelines(device,
      { ...params, glassSolarVisibilityStage: enabled });
    await owner.compilePass('glass');
    await owner.stopCompilation();
    const wanted = enabled ? ['glassSolarVisibility', 'glassSolarLighting'] : ['glassSolarLighting'];
    const graph = t.manifest.buildGlassTransportWGSL(t.ray, { ...params, glassSolarVisibilityStage: enabled });
    for (const stage of wanted) {
      const pipeline = pipelines.find(p => p.label === `pro-${stage}-pipeline`);
      if (!pipeline) throw Error('RHI did not compile ' + stage);
      const code = pipeline.compute.module.code;
      const file = stage === 'glassSolarVisibility' ? 'glass-solar-visibility.wgsl' : 'glass-solar-lighting.wgsl';
      if (code !== graph.files[file]) throw Error('RHI/manifest shader mismatch');
      modules.push({ id: !enabled ? 'baseline' : stage === 'glassSolarVisibility' ? 'visibility' : 'solar',
        stage, code, sha256: hash(code), bytes: Buffer.byteLength(code),
        entryPoint: pipeline.compute.entryPoint, layouts: pipeline.layout.bindGroupLayouts });
    }
  }
  const requiredLimits = { maxStorageBuffersPerShaderStage: 0, maxStorageTexturesPerShaderStage: 0 };
  for (const module of modules) {
    const entries = module.layouts.flatMap(layout => layout.entries);
    requiredLimits.maxStorageBuffersPerShaderStage = Math.max(requiredLimits.maxStorageBuffersPerShaderStage,
      entries.filter(e => e.buffer?.type?.includes('storage')).length);
    requiredLimits.maxStorageTexturesPerShaderStage = Math.max(requiredLimits.maxStorageTexturesPerShaderStage,
      entries.filter(e => e.storageTexture).length);
  }
  return { schemaVersion: 1, params, requiredLimits, modules,
    scope: 'Unmodified production WGSL and actual RHI explicit layouts. Pipeline compilation only, no scene dispatch. Cache and order uncontrolled; not cold-start or FPS evidence.' };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (!process.argv[2]) throw Error('Fresh .air-agents JSON path required');
  const output = resolve(process.argv[2]), parent = realpathSync(resolve(output, '..'));
  const allowed = realpathSync(new URL('../.air-agents', import.meta.url));
  const part = relative(allowed, parent);
  if (part.startsWith('..') || isAbsolute(part) || !output.endsWith('.json')) throw Error('Output outside .air-agents');
  writeFileSync(output, JSON.stringify(await buildGlassSolarProductionProbe()), { flag: 'wx' });
  console.log(output);
}

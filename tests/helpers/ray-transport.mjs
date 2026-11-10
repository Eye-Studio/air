import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import { registerPointPairReliefSource } from '../../shaders/webgpu/point-pair-relief-registration.mjs';
import { registerPointSampleFusion } from '../../shaders/webgpu/point-sample-fusion-registration.mjs';
import { registerSunlessAtmosphere } from '../../shaders/webgpu/sunless-atmosphere.mjs';
import { registerGlobalSupportStep } from '../../shaders/webgpu/global-support-step.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
export async function loadRayTransport(kind, options = {}) {
  if (!['glass', 'direct', 'specular', 'glossy'].includes(kind)) throw new Error('Unsupported transport');
  if (!options || typeof options !== 'object' || Array.isArray(options)
    || Object.keys(options).some(key => key !== 'boxRevision')) throw TypeError('Transport source options required');
  const boxRevision = options.boxRevision === undefined ? 'exit-v1' : options.boxRevision;
  if (!['entry-v0', 'exit-v1'].includes(boxRevision)) throw TypeError('Unsupported box source revision');
  const restoreScene = boxRevision === 'entry-v0'
    ? (await import('./box-source-revision.mjs')).restoreEntryNormalV0Scene : null;
  const context = { window: {} };
  registerSunlessAtmosphere(context.window);
  registerGlobalSupportStep(context.window);
  registerPointPairReliefSource(context.window);
  registerPointSampleFusion(context.window);
  (await import(pathToFileURL(resolve(root, 'shaders/webgpu/overview-relief-registration.mjs'))))
    .registerOverviewReliefSource(context.window);
  (await import(pathToFileURL(resolve(root, 'shaders/webgpu/regional-relief-registration.mjs'))))
    .registerRegionalReliefSource(context.window);
  (await import(pathToFileURL(resolve(root, 'shaders/webgpu/single-point-relief-registration.mjs'))))
    .registerSinglePointReliefSource(context.window);
  (await import(pathToFileURL(resolve(root, 'shaders/webgpu/water-secondary-registration.mjs'))))
    .registerWaterSecondaryGeometry(context.window);
  const wet = resolve(root, 'shaders/webgpu/surface-wetness-registration.mjs');
  if (existsSync(wet)) (await import(pathToFileURL(wet))).registerSurfaceWetness(context.window);
  vm.createContext(context);
  vm.runInContext(readFileSync(resolve(root, 'shaders/webgpu/global-relief.js'), 'utf8'), context);
  vm.runInContext(readFileSync(resolve(root, 'shaders/webgpu/wgsl-module-selector.js'), 'utf8'), context);
  vm.runInContext(readFileSync(resolve(root, 'engine/water/wave-model.js'), 'utf8'), context);
  const directory = resolve(root, 'shaders/webgpu');
  const files = readdirSync(directory).filter(name => name.startsWith('ray-') && name.endsWith('.js')
    && name !== 'ray-pass-manifest.js').sort();
  files.push('ray-pass-manifest.js');
  for (const file of files) {
    let chunk = readFileSync(resolve(directory, file), 'utf8');
    if (file === 'ray-scene.js' && restoreScene) chunk = restoreScene(chunk);
    vm.runInContext(chunk, context);
  }
  const name = kind[0].toUpperCase() + kind.slice(1);
  const builder = context.window['Engine' + name + 'TransportBuilder'];
  const source = context.window.EngineRayPassManifest.buildRayPassWGSL(
    context.window.EngineShaderChunks.webgpuRay, kind, { maxSpheres: 32 });
  return { builder, source, sourceRevision: Object.freeze({ boxRevision, historical: boxRevision === 'entry-v0',
    scope: 'Box scene revision only; all other factories current; not GPU/native requalification' }),
    window: context.window, lightingBuilder: context.window.EngineLightingStageBuilder, result: builder['generate' + name + 'Continuations'](source),
    tileWGSL: context.window.EngineShaderChunks.webgpuRay.createRayGlassTileWGSL(),
    ray:context.window.EngineShaderChunks.webgpuRay,manifest:context.window.EngineRayPassManifest };
}

export const loadEntryNormalV0Transport = kind => loadRayTransport(kind, { boxRevision: 'entry-v0' });

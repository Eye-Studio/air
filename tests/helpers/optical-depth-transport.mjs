import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadRayTransport } from './ray-transport.mjs';

export async function loadOpticalDepthTransport(kind) {
  const transport = await loadRayTransport(kind);
  const selector = kind === 'glass' ? transport.builder : (await loadRayTransport('glass')).builder;
  vm.runInNewContext(readFileSync(new URL('../../tools/candidates/atmosphere-optical-depth-wgsl.js', import.meta.url), 'utf8'), {
    window: { EngineShaderChunks: { webgpuRay: transport.ray }, EngineWgslModuleSelector: selector },
  });
  return transport;
}

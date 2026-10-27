import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
const root = resolve(import.meta.dirname, '..');
const { ray, manifest } = await loadRayTransport('direct');
const params = {
  maxSpheres: 32,
  worldGeometry: true,
  primaryWater: false,
  lineLighting: false,
  globalRelief: true,
  cloudTransport: false,
};
const direct = manifest.buildDirectTransportWGSL(ray, params).files['direct-prepare.wgsl'];
const atmosphere = manifest.buildRayPassWGSL(ray, 'atmosphere', params);
const context = { window: { EngineRayPassManifest: manifest } };
vm.runInNewContext(await readFile(resolve(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8'), context);
await mkdir(resolve(root, 'dist/tests'), { recursive: true });
await copyFile(
  resolve(root, 'tests/production-compile-gpu.html'),
  resolve(root, 'dist/tests/production-compile-gpu.html'),
);
await writeFile(
  resolve(root, 'dist/tests/clear-clouds-production.json'),
  JSON.stringify({
    params,
    contracts: context.window.EngineWebGPUProPipelines.getProResourceContracts(),
    passes: [
      {
        id: 'directPrepare',
        layout: 'shade',
        entryPoint: 'directMain',
        continuation: true,
        code: direct,
      },
      {
        id: 'atmosphere',
        layout: 'atmosphere',
        entryPoint: 'atmosphereMain',
        continuation: false,
        code: atmosphere,
      },
    ],
  }),
);
console.log(
  'Staged actual cloudTransport=false capability pipelines; no server/tab or default host change',
);

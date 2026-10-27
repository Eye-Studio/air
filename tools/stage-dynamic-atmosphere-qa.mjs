import { copyFile, mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import {
  dynamicAtmosphereLoops,
  dynamicAtmosphereFrame,
} from '../tests/helpers/dynamic-atmosphere-loops.mjs';
import './stage-atmosphere-cooperative-qa.mjs';
const root = resolve(import.meta.dirname, '..');
const { ray, manifest } = await loadRayTransport('direct');
const params = {
  maxSpheres: 32,
  worldGeometry: true,
  primaryWater: false,
  lineLighting: false,
  globalRelief: true,
};
const direct = manifest.buildDirectTransportWGSL(ray, params).files['direct-prepare.wgsl'];
const atmosphere = manifest.buildRayPassWGSL(ray, 'atmosphere', params);
const context = { window: { EngineRayPassManifest: manifest } };
vm.runInNewContext(await readFile(resolve(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8'), context);
await mkdir(resolve(root, 'dist/tests/helpers'), { recursive: true });
for (const file of [
  'tests/helpers/dynamic-atmosphere-loops.mjs',
  'tests/production-compile-gpu.html',
]) {
  await copyFile(resolve(root, file), resolve(root, 'dist', file));
}
await writeFile(
  resolve(root, 'dist/tests/dynamic-atmosphere-production.json'),
  JSON.stringify({
    params,
    contracts: context.window.EngineWebGPUProPipelines.getProResourceContracts(),
    passes: [
      {
        id: 'directPrepare',
        layout: 'shade',
        entryPoint: 'directMain',
        continuation: true,
        code: dynamicAtmosphereFrame(dynamicAtmosphereLoops(direct)),
      },
      {
        id: 'atmosphere',
        layout: 'atmosphere',
        entryPoint: 'atmosphereMain',
        continuation: false,
        code: dynamicAtmosphereFrame(dynamicAtmosphereLoops(atmosphere)),
      },
    ],
  }),
);
console.log(
  'Staged bounded dynamic atmosphere controls and two exact production candidates; defaults unchanged',
);

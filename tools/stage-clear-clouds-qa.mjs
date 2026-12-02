import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
const root = resolve(import.meta.dirname, '..');
const { ray, manifest } = await loadRayTransport('direct');
const clearParams = {
  maxSpheres: 32,
  worldGeometry: true,
  primaryWater: false,
  lineLighting: false,
  globalRelief: true,
  cloudTransport: false,
};
const cloudFootprintParams = {
  ...clearParams,
  cloudTransport: true,
  proPrimarySkyMiss: true,
};
const context = { window: { EngineRayPassManifest: manifest } };
vm.runInNewContext(await readFile(resolve(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8'), context);
const contracts = context.window.EngineWebGPUProPipelines.getProResourceContracts();
function buildPasses(params) {
  const direct = manifest.buildDirectTransportWGSL(ray, params).files['direct-prepare.wgsl'];
  const atmosphere = manifest.buildRayPassWGSL(ray, 'atmosphere', params);
  return [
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
  ];
}
await mkdir(resolve(root, 'dist/tests'), { recursive: true });
await copyFile(
  resolve(root, 'tests/production-compile-gpu.html'),
  resolve(root, 'dist/tests/production-compile-gpu.html'),
);
for (const [name, params] of [
  ['clear-clouds-production.json', clearParams],
  ['cloud-footprint-production.json', cloudFootprintParams],
]) {
  await writeFile(
    resolve(root, 'dist/tests', name),
    JSON.stringify({ params, contracts, passes: buildPasses(params) }),
  );
}
const footprint = manifest.buildDirectTransportWGSL(ray, cloudFootprintParams).files['direct-prepare.wgsl'];
if (!/cloudPrimaryRadialPixelCoverage/.test(footprint) || !/getPrimarySkyColorFromProMiss/.test(footprint)) {
  throw new Error('cloud-footprint fixture missing expected cloud footprint or primary-sky MISS symbols');
}
console.log(
  JSON.stringify({
    staged: true,
    profiles: ['clear-clouds', 'cloud-footprint'],
    bytes: {
      clearDirect: manifest.buildDirectTransportWGSL(ray, clearParams).files['direct-prepare.wgsl'].length,
      footprintDirect: footprint.length,
    },
    defaultsChanged: false,
  }),
);
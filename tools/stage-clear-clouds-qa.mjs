import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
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
const cloudFootprintControlParams = {
  ...cloudFootprintParams,
  cloudTransport: false,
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
const clearDirect = manifest.buildDirectTransportWGSL(ray, clearParams).files['direct-prepare.wgsl'];
const footprint = manifest.buildDirectTransportWGSL(ray, cloudFootprintParams).files['direct-prepare.wgsl'];
const controlDirect = manifest.buildDirectTransportWGSL(ray, cloudFootprintControlParams).files['direct-prepare.wgsl'];
if (!/cloudPrimaryRadialPixelCoverage/.test(footprint) || !/getPrimarySkyColorFromProMiss/.test(footprint)) {
  throw new Error('cloud-footprint fixture missing expected cloud footprint or primary-sky MISS symbols');
}
if (!/getPrimarySkyColorFromProMiss/.test(controlDirect)) {
  throw new Error('cloud-footprint-control fixture missing explicit primary-sky MISS helper');
}
if (/cloudPrimaryRadialPixelCoverage/.test(controlDirect) || /fn cloudFbm/.test(controlDirect)) {
  throw new Error('cloud-footprint-control must not retain enabled cloud transport graph');
}
if (controlDirect === clearDirect) {
  throw new Error('cloud-footprint-control silently reused unmatched clear-clouds direct source');
}
const staged = [
  ['clear-clouds-production.json', clearParams],
  ['cloud-footprint-production.json', cloudFootprintParams],
  ['cloud-footprint-control-production.json', cloudFootprintControlParams],
];
for (const [name, params] of staged) {
  await writeFile(
    resolve(root, 'dist/tests', name),
    JSON.stringify({ params, contracts, passes: buildPasses(params) }),
  );
}
console.log(
  JSON.stringify({
    staged: true,
    profiles: ['clear-clouds', 'cloud-footprint', 'cloud-footprint-control'],
    bytes: {
      clearDirect: clearDirect.length,
      footprintDirect: footprint.length,
      controlDirect: controlDirect.length,
    },
    sha256: {
      clearDirect: createHash('sha256').update(clearDirect).digest('hex'),
      controlDirect: createHash('sha256').update(controlDirect).digest('hex'),
    },
    defaultsChanged: false,
  }),
);
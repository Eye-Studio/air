import { copyFile, mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { createReliefHeaderCacheCandidate } from '../tests/helpers/relief-header-cache-candidate.mjs';
import './stage-point-field-qa.mjs';

const root = resolve(import.meta.dirname, '..');
const { ray, manifest } = await loadRayTransport('direct');
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  lineLighting: false, globalRelief: true };
const graph = manifest.buildDirectTransportWGSL(ray, params);
const oracle = graph.files['direct-prepare.wgsl'];
const cached = createReliefHeaderCacheCandidate(oracle);
if (cached === oracle) throw Error('Vacuous uncached compile oracle');
const context = { window: { EngineRayPassManifest: manifest } };
vm.runInNewContext(await readFile(resolve(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8'), context);
const contracts = context.window.EngineWebGPUProPipelines.getProResourceContracts();
const target = resolve(root, 'dist/tests/relief-header-cache-gpu.html');
await mkdir(dirname(target), { recursive: true });
await copyFile(resolve(root, 'tests/relief-header-cache-gpu.html'), target);
await mkdir(resolve(root, 'dist/tests/helpers'), { recursive: true });
await copyFile(resolve(root, 'tests/helpers/relief-header-cache-candidate.mjs'),
  resolve(root, 'dist/tests/helpers/relief-header-cache-candidate.mjs'));
await writeFile(resolve(root, 'dist/tests/relief-header-production.json'), JSON.stringify({
  params, entryPoint: graph.manifest.entryPoint, contracts, cached, oracle,
  atmosphere: manifest.buildRayPassWGSL(ray, 'atmosphere', params),
}));
console.log('Staged exact header-cache controls and production dry-world Direct prepare; no server/tab started');

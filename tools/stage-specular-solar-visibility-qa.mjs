import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { buildSpecularCompactFixture } from './specular-compact-fixture.mjs';
import { splitSpecularSolarVisibility, splitSpecularSkyStage } from './candidates/specular-solar-splits.mjs';

const root = resolve(import.meta.dirname, '..');
const { ray, manifest, lightingBuilder } = await loadRayTransport('specular');
const { builder } = await loadRayTransport('glass');
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  lineLighting: false, globalRelief: true, cloudTransport: false, pruneStageFunctions: false };
const skySplit = process.argv.includes('--sky');
const visibilityGraph = splitSpecularSolarVisibility(manifest.buildSpecularTransportWGSL(ray, params), builder.functionRange);
const graph = skySplit ? splitSpecularSkyStage(visibilityGraph, builder.functionRange) : visibilityGraph;
const context = { window: { EngineRayPassManifest: manifest } };
vm.runInNewContext(await readFile(resolve(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8'), context);
const passes = [skySplit ? 'sky-lighting' : 'solar-visibility', 'solar-lighting'].map(name => ({
  id: `specular-${name}`, layout: 'specular', entryPoint: 'specularMain', continuation: true,
  code: builder.selectStageModuleSource(graph.files[`specular-${name}.wgsl`], 'specularMain'),
}));
await mkdir(resolve(root, 'dist/tests'), { recursive: true });
for (const name of ['specular-compact-gpu.html', 'production-compile-gpu.html']) {
  await copyFile(resolve(root, 'tests', name), resolve(root, 'dist/tests', name));
}
await writeFile(resolve(root, 'dist/tests/specular-solar-visibility-fixture.json'),
  JSON.stringify(await buildSpecularCompactFixture({ solarVisibility: true, skySplit })));
await writeFile(resolve(root, `dist/tests/specular-${skySplit ? 'sky-' : ''}solar-visibility-production.json`),
  JSON.stringify({ params, contracts: context.window.EngineWebGPUProPipelines.getProResourceContracts(), passes }));
console.log(JSON.stringify({ staged: true, defaultsChanged: false,
  passes: passes.map(({ id, code }) => ({ id, bytes: code.length })), bytesPerPixel: graph.manifest.bytesPerPixel }));

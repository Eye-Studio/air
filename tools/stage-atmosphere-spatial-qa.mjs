import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import { loadRayTransport } from '../tests/helpers/ray-transport.mjs';
import { transformAtmosphereSpatialLayout } from './candidates/atmosphere-spatial-layout.mjs';

const root = resolve(import.meta.dirname, '..');
for (const path of ['tests/atmosphere-composite-gpu.html', 'tools/candidates/atmosphere-spatial-layout.mjs',
  'shaders/webgpu/wgsl-module-selector.js', 'shaders/webgpu/ray-header.js',
  'shaders/webgpu/ray-atmosphere.js', 'shaders/webgpu/ray-sky.js',
  'shaders/webgpu/ray-pro-effects-atmos.js', 'shaders/webgpu/ray-effects-atmos-entry.js',
  'shaders/webgpu/ray-atmosphere-cooperative.js']) {
  const target = resolve(root, 'dist', path);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(resolve(root, path), target);
}
const { ray, manifest } = await loadRayTransport('direct');
const params = { maxSpheres: 32, worldGeometry: true, primaryWater: false,
  lineLighting: false, globalRelief: true, cloudTransport: false, cooperativeAtmosphere: true };
const code = transformAtmosphereSpatialLayout(manifest.buildRayPassWGSL(ray, 'atmosphere', params));
const context = { window: { EngineRayPassManifest: manifest } };
vm.runInNewContext(await readFile(resolve(root, 'rhi/webgpu-pro-pipelines.js'), 'utf8'), context);
const contracts = context.window.EngineWebGPUProPipelines.getProResourceContracts();
await writeFile(resolve(root, 'dist/tests/atmosphere-spatial-compile.json'), JSON.stringify({ params,
  sceneLayout: contracts.sceneLayout, targetLayout: contracts.layouts.atmosphere,
  code, sha256: createHash('sha256').update(code).digest('hex'),
  scope: 'Actual full-relief clear dry-world atmospheric compositor with spatial16 workgroup layout. No sample/geometry/precision changes. Compilation only; NOT whole scene, image or FPS acceptance.' }));
await copyFile(resolve(root, 'tests/atmosphere-spatial-compile.html'), resolve(root, 'dist/tests/atmosphere-spatial-compile.html'));
console.log(JSON.stringify({ staged: true, bytes: code.length, sha256: createHash('sha256').update(code).digest('hex'), defaultsChanged: false }));

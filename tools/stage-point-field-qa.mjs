import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import './stage-relief-qa.mjs';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
for (const file of ['tests/point-height-field-gpu.html', 'tests/point-relief-gpu.html', 'tests/planet-wide-rays-gpu.html', 'engine/terrain/point-height-field.mjs',
  'shaders/webgpu/point-height-field.mjs', 'shaders/webgpu/global-relief.js',
  'engine/terrain/gpu-packet.js', 'engine/water/gpu-packet.js', 'rhi/webgpu-scene-buffers.js',
  'shaders/webgpu/ray-intersections.js', 'engine/terrain/point-relief.mjs', 'engine/terrain/global-relief.mjs']) {
  const target = resolve(root, 'dist', file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(resolve(root, file), target);
}
for (const [name, address] of [['alps', 'N46_00_E009_00_DEM/1544-1544-513'],
  ['moscow', 'N55_00_E037_00_DEM/1232-644-513']]) {
  for (const ext of ['bin', 'json']) {
    const source = `assets/world/terrain/copernicus-dem-30m/windows/Copernicus_DSM_COG_10_${address}.${ext}`;
    const target = resolve(root, 'dist/tests/data/point-relief', `${name}.${ext}`);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(resolve(root, source), target);
  }
}
console.log('Staged point-field QA in existing dist; no server started');

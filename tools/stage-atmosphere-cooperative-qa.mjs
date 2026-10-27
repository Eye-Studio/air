import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import './stage-point-field-qa.mjs';
const root = resolve(import.meta.dirname, '..');
for (const file of ['tests/atmosphere-cooperative-gpu.html',
  'tests/helpers/dynamic-atmosphere-loops.mjs',
  'tests/atmosphere-composite-gpu.html', 'shaders/webgpu/ray-sky.js',
  'shaders/webgpu/ray-pro-effects-atmos.js', 'shaders/webgpu/ray-effects-atmos-entry.js',
  'shaders/webgpu/wgsl-module-selector.js', 'shaders/webgpu/ray-header.js',
  'shaders/webgpu/ray-atmosphere.js', 'shaders/webgpu/ray-atmosphere-cooperative.js']) {
  const destination = resolve(root, 'dist', file);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(resolve(root, file), destination);
}
console.log('Staged exact cooperative atmosphere QA; no server or tab started');

import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..');
for (const file of ['tests/primary-sky-owner-gpu.html', 'shaders/webgpu/ray-effects-atmos-entry.js', 'shaders/webgpu/ray-pro-effects-atmos.js']) {
  const destination = resolve(root, 'dist', file);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(resolve(root, file), destination);
}
console.log('Staged exact primary sky ownership QA; no server or tab started');

import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
for (const file of ['tests/point-height-field-gpu.html', 'engine/terrain/point-height-field.mjs',
  'shaders/webgpu/point-height-field.mjs']) {
  const target = resolve(root, 'dist', file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(resolve(root, file), target);
}
console.log('Staged point-field QA in existing dist; no server started');

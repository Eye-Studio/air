import { readFile, mkdir, copyFile } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const staged = new Set();
async function stage(file) {
  const path = resolve(root, file);
  const local = relative(root, path);
  if (local.startsWith('..') || isAbsolute(local)) throw Error('QA source outside workspace');
  if (staged.has(path)) return;
  staged.add(path);
  const target = resolve(root, 'dist', relative(root, path));
  await mkdir(dirname(target), { recursive: true });
  await copyFile(path, target);
  if (!/\.(?:m?js)$/.test(path)) return;
  const source = await readFile(path, 'utf8');
  for (const match of source.matchAll(/(?:from\s*|import\s*)['"](\.[^'"]+)['"]/g)) {
    await stage(relative(root, resolve(dirname(path), match[1])));
  }
}
for (const file of ['tests/planet-detail-sampling-gpu.html', 'engine/world.js',
  'env/browser/boot-progress.js',
  'shaders/webgpu/mipmap.js', 'shaders/webgpu/ray-scene.js', 'shaders/webgpu/post.js',
  'tests/helpers/static-photo-post-gpu.mjs', 'rhi/webgpu-textures.js',
  'env/browser/planet-imagery.mjs', 'env/browser/streamed-detail-imagery.mjs',
  'env/browser/geographic-view.mjs']) await stage(file);
console.log(`Staged ${staged.size} exact planet imagery QA sources; no server or tab created`);

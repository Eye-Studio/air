import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..'), out = process.argv[2];
if (!out || !path.isAbsolute(out)) throw Error('Absolute new QA directory required');
await mkdir(out);
const files = {
  'index.html': 'tests/relief-world-frame-gpu.html',
  'terrain-packet.js': 'engine/terrain/gpu-packet.js', 'water-packet.js': 'engine/water/gpu-packet.js',
  'relief-world-frame.js': 'engine/terrain/relief-world-frame.js',
  'webgpu-scene-buffers.js': 'rhi/webgpu-scene-buffers.js', 'webgpu-uniforms.js': 'rhi/webgpu-uniforms.js',
};
const sources = [];
for (const [target, source] of Object.entries(files)) {
  const bytes = await readFile(path.join(root, source));
  await copyFile(path.join(root, source), path.join(out, target));
  sources.push({ source, target, sha256: createHash('sha256').update(bytes).digest('hex') });
}
await writeFile(path.join(out, 'sources.json'), JSON.stringify({ scope: 'world uniform/source producer only; no game or FPS acceptance', sources }, null, 2));
console.log(JSON.stringify({ out, sources: sources.length }));

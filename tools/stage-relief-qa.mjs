import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = ['tests/global-relief-gpu.html', 'tests/global-relief-oblique-gpu.html', 'shaders/webgpu/global-relief.js',
  'tests/relief-gpu-benchmark.mjs', 'tests/relief-benchmark-stats.mjs',
  'shaders/webgpu/ray-intersections.js', 'engine/terrain/gpu-packet.js',
  'engine/water/gpu-packet.js', 'rhi/webgpu-scene-buffers.js',
  'env/browser/global-relief.mjs', 'env/browser/fine-relief.mjs', 'env/browser/point-relief.mjs',
  'engine/terrain/planet-relief-stream.mjs', 'engine/terrain/fine-relief-loader.mjs',
  'engine/terrain/point-relief-loader.mjs', 'engine/terrain/relief-view-query.mjs',
  'engine/terrain/point-relief-demand.mjs', 'engine/terrain/point-height-field.mjs', 'engine/terrain/copernicus-source.mjs',
  'engine/terrain/global-relief.mjs', 'engine/terrain/fine-relief.mjs',
  'engine/terrain/fine-parent-representation.mjs', 'engine/terrain/fine-relief-layout.mjs',
  'engine/terrain/fine-parent-trace-contract.mjs', 'engine/terrain/fine-parent-trace-bounds.mjs',
  'engine/terrain/relief-residency.mjs', 'engine/terrain/relief-tile.mjs',
  'engine/terrain/relief-interests.mjs', 'engine/terrain/relief-camera-residency.mjs',
  'engine/terrain/relief-migration.mjs'];
files.push('engine/terrain/etopo-source.mjs', 'engine/terrain/relief-interests.mjs', 'engine/terrain/point-relief.mjs');
const pack = 'assets/world/terrain/global/tiles-60s';
files.push(`${pack}/manifest.json`);
for (const [x, y] of [[37, 8], [37, 9], [38, 8], [38, 9], [39, 8], [39, 9],
  [71, 17], [71, 18], [0, 17], [0, 18], [1, 17], [1, 18],
  [21, 24], [21, 25], [22, 24], [22, 25]]) {
  files.push(`${pack}/${x}/${y}.airtile`);
}
// QA overlay only; npm build deliberately replaces dist. This is not a
// production asset distributor and never starts another HTTP/GPU process.
for (const file of files) {
  const target = resolve(root, 'dist', file);
  await mkdir(dirname(target), { recursive: true });
  await copyFile(resolve(root, file), target);
}
console.log(`Staged ${files.length} exact QA sources/assets in dist; no server started`);

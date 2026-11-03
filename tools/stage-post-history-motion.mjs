import { readFile, writeFile, mkdir, lstat, realpath } from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
const target = process.argv[2];
if (!target || !path.isAbsolute(target)) throw Error('Supply a new absolute staging directory.');
const resolved = path.resolve(target);
// Refuse linked parents: this utility must not publish through a donor junction.
for (let cursor = path.dirname(resolved); ; cursor = path.dirname(cursor)) {
  const info = await lstat(cursor);
  if (!info.isDirectory() || info.isSymbolicLink()) throw Error(`Unsafe parent: ${cursor}`);
  if (cursor === path.dirname(cursor)) break;
}
const baseline = (await readFile(path.join(sourceRoot, 'tests/fixtures/post-history-before.wgsl'), 'utf8')).replaceAll('\r\n', '\n');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
if (sha(baseline) !== '10dffb923aee138ac1fb400f3a51e23f2217a2848e010626e5505d2011321c1e') throw Error('Baseline identity mismatch.');
const context = { window: {} };
vm.runInNewContext(await readFile(path.join(sourceRoot, 'shaders/webgpu/post.js'), 'utf8'), context);
const candidate = context.window.EngineShaderChunks.webgpuPost.createPostWGSL('rgba16float');
const files = new Map([
  ['index.html', await readFile(path.join(sourceRoot, 'tests/post-history-motion-gpu.html'))],
  ['post-history-motion-gpu.mjs', await readFile(path.join(sourceRoot, 'tests/helpers/post-history-motion-gpu.mjs'))],
  ['baseline-post.wgsl', baseline], ['candidate-post.wgsl', candidate],
]);
await mkdir(resolved); // Exclusive immutable slot; never overwrite a previous test.
if ((await realpath(resolved)).toLowerCase() !== resolved.toLowerCase()) throw Error('Staging path changed.');
const manifest = { scope: 'Standalone post history oracle; not a game build', files: [] };
for (const [name, bytes] of files) {
  await writeFile(path.join(resolved, name), bytes, { flag: 'wx' });
  manifest.files.push({ name, sha256: sha(bytes), bytes: Buffer.byteLength(bytes) });
}
await writeFile(path.join(resolved, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ directory: resolved, ...manifest }, null, 2));

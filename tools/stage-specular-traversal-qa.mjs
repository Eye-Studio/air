import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
const root = resolve(import.meta.dirname, '..'), args = process.argv.slice(2);
if (args.length > 1) throw Error('Expected at most one explicit dist directory');
const dist = resolve(args[0] || join(root, 'dist'));
const info = JSON.parse(await readFile(join(dist, 'build-info.json'), 'utf8'));
if (!/^[a-f0-9]{40}$/.test(info.revision) || info.dirty !== false) throw Error('Clean local base artifact required');
const inputs = [
  ['tests/specular-traversal-runtime.html', 'specular-traversal-runtime.html'],
  ['tools/candidates/specular-traversal-diagnostics.mjs', 'specular-traversal-diagnostics.mjs'],
  ['tools/candidates/read-fx-diagnostics.mjs', 'read-fx-diagnostics.mjs'],
  ['rhi/webgpu-frame-targets.js', 'traversal-frame-targets.js'],
];
const prepared = [];
for (const [source, target] of inputs) {
  const bytes = await readFile(join(root, source));
  if (bytes.length < 100 || bytes.length > 64 * 1024) throw Error('QA source budget');
  prepared.push({ target, bytes, sha256: createHash('sha256').update(bytes).digest('hex') });
}
const targetRoot = join(dist, 'ground'); await mkdir(targetRoot, { recursive: true });
for (const { target, bytes } of prepared) await writeFile(join(targetRoot, target), bytes);
const receipt = { scope: 'Loopback diagnostic overlay; ordinary bundle/build-info unchanged',
  baseRevision: info.revision, files: prepared.map(({ target, bytes, sha256 }) => ({ target, bytes: bytes.length, sha256 })) };
await writeFile(join(targetRoot, 'specular-traversal-stage.json'), JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt, null, 2));

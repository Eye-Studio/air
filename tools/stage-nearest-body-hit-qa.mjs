import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';

const root = resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
if (args.length > 1) throw Error('Expected at most one explicit dist directory');
const dist = resolve(args[0] || join(root, 'dist'));
const info = JSON.parse(await readFile(join(dist, 'build-info.json'), 'utf8'));
if (!/^[a-f0-9]{40}$/.test(info.revision) || info.dirty !== false) throw Error('Clean local base artifact required');
const inputs = [
  ['tests/nearest-body-hit-runtime.html', 'nearest-body-hit-runtime.html'],
  ['tools/candidates/nearest-body-hit.mjs', 'nearest-body-hit.mjs'],
];
const prepared = [];
for (const [source, target] of inputs) {
  const bytes = await readFile(join(root, source));
  if (bytes.length < 100 || bytes.length > 64 * 1024) throw Error('Bounded QA source budget');
  prepared.push({ target, bytes, sha256: createHash('sha256').update(bytes).digest('hex') });
}
const targetRoot = join(dist, 'ground');
await mkdir(targetRoot, { recursive: true });
for (const { target, bytes } of prepared) await writeFile(join(targetRoot, target), bytes);
const receipt = { scope: 'Loopback test overlay; ordinary artifact and build-info unchanged',
  baseRevision: info.revision, files: prepared.map(({ target, bytes, sha256 }) => ({ target, bytes: bytes.length, sha256 })) };
await writeFile(join(targetRoot, 'nearest-body-hit-stage.json'), JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify(receipt, null, 2));

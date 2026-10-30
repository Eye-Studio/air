import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
const root = resolve(import.meta.dirname, '..'), [profile, directory, ...extra] = process.argv.slice(2);
if (profile !== 'point-core' || extra.length) throw Error('Expected point-core and optional served dist directory');
const dist = resolve(directory || join(root, 'dist'));
const info = JSON.parse(await readFile(join(dist, 'build-info.json'), 'utf8'));
if (!/^[a-f0-9]{40}$/.test(info.revision) || info.dirty !== false) throw Error('Clean local base artifact required');
const prepared = [];
async function source(path, prefix, extension) {
  const bytes = await readFile(join(root, path));
  if (bytes.length < 100 || bytes.length > 64 * 1024) throw Error('Comparison source budget');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const target = extension === 'html' ? `${prefix}.html` : `${prefix}.${sha256.slice(0, 10)}.mjs`;
  prepared.push({ target, bytes, sha256 }); return './' + target;
}
await source('tests/transport-comparison-runtime.html', 'transport-comparison-runtime', 'html');
const candidateModule = await source('tools/candidates/point-core-short-circuit.mjs', 'transport-candidate', 'mjs');
const hostModule = await source('tools/candidates/transport-comparison-host.mjs', 'transport-comparison-host', 'mjs');
const config = { id: profile, name: 'Point-core parent short circuit', candidateModule, hostModule,
  exportName: 'applyPointCoreShortCircuitGraph', allowedFiles: ['specular-expand.wgsl'], baseRevision: info.revision,
  scope: 'Loopback single-stage comparison; ordinary bundle/build-info unchanged',
  files: prepared.map(({ target, bytes, sha256 }) => ({ target, bytes: bytes.length, sha256 })) };
const targetRoot = join(dist, 'ground'); await mkdir(targetRoot, { recursive: true });
for (const { target, bytes } of prepared) await writeFile(join(targetRoot, target), bytes);
await writeFile(join(targetRoot, 'transport-comparison-config.json'), JSON.stringify(config, null, 2) + '\n');
console.log(JSON.stringify(config, null, 2));

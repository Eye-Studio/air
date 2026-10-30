import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
const root = resolve(import.meta.dirname, '..');
if (process.argv.length > 3) throw Error('Expected optional served dist directory');
const dist = resolve(process.argv[2] || join(root, 'dist'));
const buildInfo = JSON.parse(await readFile(join(dist, 'build-info.json'), 'utf8'));
if (!/^[a-f0-9]{40}$/.test(buildInfo.revision) || buildInfo.dirty !== false) throw Error('Clean base artifact required');
const result = await build({ stdin: { contents: `export { installTransportWorkloadHost } from './tools/candidates/transport-workload-host.mjs';
export { encodeTransportWorkload, extractSpecularTileRays } from './tools/candidates/transport-workload-binary.mjs';`,
  resolveDir: root, sourcefile: 'transport-workload-entry.mjs' }, bundle: true, platform: 'browser', format: 'esm', write: false, legalComments: 'none' });
const bytes = result.outputFiles[0].contents;
if (bytes.length > 128 * 1024) throw Error('Workload overlay budget exceeded');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const name = `transport-workload.${sha256.slice(0, 10)}.mjs`;
const target = join(dist, 'ground'); await mkdir(target, { recursive: true });
await writeFile(join(target, name), bytes);
await writeFile(join(target, 'transport-workload-runtime.html'), await readFile(join(root, 'tests/transport-workload-runtime.html')));
const config = { module: './' + name, sha256, bytes: bytes.length, buildInfo,
  scope: 'Loopback QA: actual Prepare scratch copy; no shader transform or production bundle changes' };
await writeFile(join(target, 'transport-workload-config.json'), JSON.stringify(config, null, 2) + '\n');
console.log(JSON.stringify(config, null, 2));

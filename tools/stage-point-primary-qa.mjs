import { readFile, readdir, mkdir, copyFile, writeFile } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { createHash } from 'node:crypto';

const [input, output] = process.argv.slice(2);
if (!input || !output || process.argv.length !== 4) throw Error('Expected built dist and private dist/tests destination');
const dist = resolve(input), target = resolve(output);
if (dist === target || !target.replaceAll('\\', '/').includes('/dist/tests/')) throw Error('Private QA destination required');
const names = (await readdir(dist)).filter(n => /^(app|character|styles)\.[a-f0-9]+\.(js|css)$/.test(n));
if (names.length !== 3 || new Set(names.map(n => n.split('.')[0])).size !== 3) throw Error('Complete unique built entry set required');
let html = await readFile(resolve(dist, 'ground/index.html'), 'utf8');
if (!/<base href="\/"\s*\/>/.test(html)) throw Error('Shared root asset base required');
const assets = [];
await mkdir(target, { recursive: true });
for (const name of names) {
  const bytes = await readFile(resolve(dist, name)), sha256 = createHash('sha256').update(bytes).digest('hex');
  if (!sha256.startsWith(name.split('.')[1])) throw Error('Built asset identity mismatch');
  await copyFile(resolve(dist, name), resolve(target, name));
  html = html.replaceAll(name, '/tests/' + basename(target) + '/' + name);
  assets.push({ name, sha256, bytes: bytes.length });
}
await writeFile(resolve(target, 'index.html'), html);
const report = { schema: 1, scope: 'Built private entry overlay on existing server assets; not public/runtime acceptance',
  build: JSON.parse(await readFile(resolve(dist, 'build-info.json'), 'utf8')), assets };
await writeFile(resolve(target, 'stage.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ scope: report.scope, revision: report.build.revision, assets }));

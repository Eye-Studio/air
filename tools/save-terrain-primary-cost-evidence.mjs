import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { analyzeTerrainPrimaryCost } from './terrain-primary-cost-analysis.mjs';

// Archive a completed report without rerunning GPU work. Served sources must
// still match the research tree; reject rather than pin a different revision.
const [reportPath, servedPath] = process.argv.slice(2);
if (!reportPath || !servedPath) throw Error('Usage: node tools/save-terrain-primary-cost-evidence.mjs REPORT SERVED_ROOT');
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const input = readFileSync('docs/evidence/terrain-primary-cost-input-20261105.json');
const report = readFileSync(reportPath);
const global = readFileSync('docs/evidence/terrain-primary-global-20261105.f32');
const analysis = analyzeTerrainPrimaryCost(JSON.parse(report), input, global);
const sourceLfSha256 = {};
function pin(directory) {
  for (const name of readdirSync(directory)) {
    const path = resolve(directory, name);
    if (statSync(path).isDirectory()) { pin(path); continue; }
    if (!/\.(mjs|html)$/.test(name)) continue;
    const key = relative(resolve(servedPath), path).replaceAll('\\', '/');
    const served = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
    const current = readFileSync(key, 'utf8').replace(/\r\n/g, '\n');
    if (served !== current) throw Error('Served source mismatch: ' + key);
    sourceLfSha256[key] = sha(served);
  }
}
pin(resolve(servedPath));
if (Object.keys(sourceLfSha256).length !== 14) throw Error('Expected fourteen served source files');
const prefix = 'docs/evidence/terrain-primary-cost-';
for (const [kind, bytes] of [['input', input], ['report', report]]) {
  writeFileSync(`${prefix}${kind}-20261105.json.gz`, gzipSync(bytes));
}
writeFileSync(`${prefix}pins-20261105.json`, JSON.stringify({ input: sha(input), report: sha(report), global: sha(global) }, null, 2) + '\n');
writeFileSync(`${prefix}analysis-20261105.json`, JSON.stringify({ ...analysis, sourceLfSha256 }, null, 2) + '\n');
console.log(JSON.stringify(analysis, null, 2));

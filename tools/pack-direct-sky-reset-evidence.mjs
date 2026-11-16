import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createHash } from 'node:crypto';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { summarizeSkyResetCost } from './helpers/direct-sky-reset-cost-summary.mjs';
const [input, destination] = process.argv.slice(2); assert.ok(input && destination);
const root = resolve(input), entries = {}, sha = bytes => createHash('sha256').update(bytes).digest('hex');
entries['owner.json'] = await readFile(join(root, 'owner.json'));
assert.equal(JSON.parse(entries['owner.json']).passed, true);
for (const item of await readdir(join(root, 'probe'), { withFileTypes: true })) {
  assert.ok(item.isFile()); entries['probe/' + item.name] = await readFile(join(root, 'probe', item.name));
}
const report = JSON.parse(entries['probe/report.json']);
assert.equal(report.variant, 'directional-sky-reset-cost'); assert.deepEqual(report.errors, []);
for (const [name, pin] of Object.entries(report.pins)) {
  const bytes = entries['probe/' + name]; assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256);
}
entries['cost-summary.json'] = Buffer.from(JSON.stringify(summarizeSkyResetCost(JSON.parse(entries['probe/records.json'])), null, 2));
entries['source/cost-summary.mjs'] = await readFile(new URL('./helpers/direct-sky-reset-cost-summary.mjs', import.meta.url));
entries['index.json'] = Buffer.from(JSON.stringify({ format: 'air-full-direct-sky-reset/v1',
  pins: Object.fromEntries(Object.entries(entries).map(([name, bytes]) => [name, { bytes: bytes.length, sha256: sha(bytes) }])) }, null, 2));
const zip = zipSync(entries, { level: 6 }); await writeFile(resolve(destination), zip, { flag: 'wx' });
console.log(JSON.stringify({ bytes: zip.length, sha256: sha(zip) }));

import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { zipSync, unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { appendPointLocalStatistics } from './research/point-local-statistics.mjs';
const [input, destination] = process.argv.slice(2); assert.ok(input && destination);
const root = resolve(input), out = resolve(destination), files = {};
const sha = b => createHash('sha256').update(b).digest('hex');
const owner = JSON.parse(await readFile(join(root, 'owner.json')));
const report = JSON.parse(await readFile(join(root, 'probe/report.json')));
assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
assert.equal(report.passed, true); assert.deepEqual(report.errors, []);
const base = await readFile(new URL('../docs/evidence/ordinary-point-cost-qualified-20261110/qualification.zip', import.meta.url));
const baseSha = '29b7c66e89def0b1eceed435f1cd19bdc8b9b7f3254d8f7988e34ea5c1dc981d'; assert.equal(sha(base), baseSha);
const zip = unzipSync(base), index = JSON.parse(Buffer.from(zip['index.json']));
const getBase = name => { const p = index.entries['probe/' + name]; assert.ok(p); const b = Buffer.from(zip['blobs/' + p.sha256]); assert.equal(sha(b), p.sha256); return b; };
const logicalBytes = getBase('scene-18.bin');
const logical = new Float32Array(logicalBytes.buffer, logicalBytes.byteOffset, logicalBytes.length / 4);
const stats = appendPointLocalStatistics(logical);
const gpuBytes = Buffer.from(stats.gpuPacket.buffer);
for (const [name, pin] of Object.entries(report.pins)) {
  const b = await readFile(join(root, 'probe', name)); assert.equal(b.length, pin.bytes); assert.equal(sha(b), pin.sha256);
  if (name === 'logical.bin') assert.deepEqual(b, logicalBytes);
  else if (name === 'gpu.bin') assert.deepEqual(b, gpuBytes);
  else files['probe/' + name] = b;
}
assert.deepEqual(files['probe/frame.bin'], getBase('frame.bin'));
const baseline = files['probe/baseline.bin'], cached = files['probe/cached.bin'], mutated = files['probe/mutated.bin'];
assert.equal(cached.length, (report.count + 1) * 16); assert.deepEqual(cached, baseline);
assert.equal(cached.readFloatLE(0), 1); assert.equal(files['probe/invalid.bin'].readFloatLE(0), 0);
let changed = 0;
for (let at = 16; at < cached.length; at += 4) {
  assert.ok(Number.isFinite(cached.readFloatLE(at)));
  if (cached.readUInt32LE(at) !== mutated.readUInt32LE(at)) changed++;
}
assert.ok(changed > 0); assert.equal(report.changed, changed);
files['owner.json'] = Buffer.from(JSON.stringify(owner)); files['probe/report.json'] = Buffer.from(JSON.stringify(report));
files['linked-inputs.json'] = Buffer.from(JSON.stringify({ archiveSha256: baseSha,
  logical: 'probe/scene-18.bin', gpu: 'appendPointLocalStatistics(logical).gpuPacket',
  scope: 'Large inputs linked to authenticated real point capture; GPU trailer rederived exactly' }));
for (const path of ['tools/research/point-local-statistics.mjs', 'tools/research/point-local-statistics-source.mjs', 'tools/point-local-statistics-gpu.mjs'])
  files['source-' + path.replaceAll('/', '__')] = await readFile(new URL('../' + path, import.meta.url));
const summary = { count: report.count, changed, logicalBytes: logicalBytes.length, gpuBytes: gpuBytes.length,
  addedBytes: gpuBytes.length - logicalBytes.length,
  scope: 'GPU field/bound sample equivalence with nonvacuous cache use; no full roots, image, frame cost or default admission' };
files['summary.json'] = Buffer.from(JSON.stringify(summary));
await mkdir(out); const archive = Buffer.from(zipSync(files, { level: 9 }));
await writeFile(join(out, 'qualification.zip'), archive, { flag: 'wx' });
await writeFile(join(out, 'summary.json'), JSON.stringify({ ...summary, archiveBytes: archive.length, archiveSha256: sha(archive) }, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ ...summary, archiveBytes: archive.length, archiveSha256: sha(archive) }));

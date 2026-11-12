import assert from 'node:assert/strict';
import {readFile, readdir, mkdir, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from '../tests/helpers/rocket-evidence-cas.mjs';
import {checkCoverRefinement} from './relief-cover-refine-gpu.mjs';

const [input, output] = process.argv.slice(2), root = resolve(input), out = resolve(output);
const files = {};
for (const name of ['owner.json', 'stdout.log', 'stderr.log', ...(await readdir(join(root, 'probe'))).map(n => 'probe/' + n)]) files[name] = await readFile(join(root, name));
const load = name => loadRocketEvidence(new URL('../docs/evidence/' + name + '/', import.meta.url), []);
const exact = load('relief-field-gpu-20261112'), cover = load('relief-field-cover-20261112');
const reference = evidence => evidence.blob(evidence.archive.cases.field.files['probe/actual.bin']);
const report = JSON.parse(files['probe/report.json']), owner = JSON.parse(files['owner.json']);
assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
assert.equal(report.passed, true); assert.equal(report.resourcesDestroyed, 13); assert.deepEqual(report.errors, []);
assert.equal(report.samples.length, report.paired === true ? 12 : 5);
for (let i = 0; i < report.samples.length; i++) {
  assert.deepEqual(checkCoverRefinement(files[`probe/coarse-${i}.bin`], files[`probe/merged-${i}.bin`], reference(cover), reference(exact)), report.samples[i].checked);
  const raw = files[`probe/timestamps-${i}.bin`]; assert.equal(raw.length, 160);
  const t = Array.from({length: 20}, (_, n) => raw.readBigUInt64LE(n * 8));
  assert.ok(t[0] > 0n); for (let n = 1; n < 20; n++) assert.ok(t[n] >= t[n - 1]);
  assert.equal(Number(t[19] - t[0]) / 1e6, report.samples[i].gpuMs.total);
}
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const archive = {parents: [], blobs: {}, cases: {refinement: {files: {}}}};
for (const [name, bytes] of Object.entries(files)) {
  const hash = sha(bytes); archive.blobs[hash] = {bytes: bytes.length, base64: bytes.toString('base64')};
  archive.cases.refinement.files[name] = {bytes: bytes.length, sha256: hash};
}
const bytes = gzipSync(JSON.stringify(archive), {level: 9});
const manifest = {bytes: bytes.length, sha256: sha(bytes), parents: [], referenceArchives: {exact: exact.manifest.sha256, cover: cover.manifest.sha256}, scope: report.scope};
await mkdir(out); await writeFile(join(out, 'capture.json.gz'), bytes, {flag: 'wx'});
await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', {flag: 'wx'});
console.log(JSON.stringify(manifest));

import assert from 'node:assert/strict';
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { verifyAerialRgbStates } from './verify-aerial-rgb-rhi.mjs';

const [input, output] = process.argv.slice(2);
assert.ok(input && output, 'Supply terminal capture directory and fresh archive directory');
const directory = resolve(input), files = {}, blobs = {};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function add(name, bytes) {
  const hash = sha(bytes); assert.ok(!files[name]);
  files[name] = { sha256: hash, bytes: bytes.length };
  blobs[hash] ??= { base64: bytes.toString('base64'), bytes: bytes.length };
}
async function walk(prefix = '') {
  for (const entry of await readdir(join(directory, prefix), { withFileTypes: true })) {
    const name = prefix ? prefix + '/' + entry.name : entry.name;
    assert.ok(!entry.isSymbolicLink());
    if (entry.isDirectory()) await walk(name);
    else { assert.ok(entry.isFile()); add(name, await readFile(join(directory, name))); }
  }
}
await walk();
const read = async name => {
  const entry = files[name]; assert.ok(entry, 'Missing evidence ' + name);
  const bytes = Buffer.from(blobs[entry.sha256].base64, 'base64');
  assert.equal(bytes.length, entry.bytes); assert.equal(sha(bytes), entry.sha256); return bytes;
};
const json = async name => JSON.parse((await read(name)).toString('utf8'));
const owner = await json('owner.json');
assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false); assert.equal(owner.passed, true);
const final = await json('probe/final-progress.json');
assert.deepEqual(final.errors, []); assert.deepEqual(final.diagnostics, []);
const prepared = await json('probe/prepared-status.json');
assert.equal(prepared.core.state, 'ready'); assert.equal(prepared.reflection.base, 'ready');
const settings = await json('probe/input-settings.json');
assert.equal(settings.aerialRgbHDRComparison, true); assert.equal(settings.diagnosticOnly, true);
const provenance = await json('probe/source-provenance.json');
const root = resolve(provenance.sourceRoot);
for (const source of provenance.files) {
  const path = resolve(root, source.relativePath);
  assert.ok(path.startsWith(root + sep));
  const bytes = await readFile(path); assert.equal(sha(bytes), source.sha256, source.relativePath);
  add('runtime-source/' + source.relativePath, bytes);
}
// This is a Git restoration, explicitly not an independent prelaunch helper receipt.
const helper = execFileSync('git', ['show', 'c14a6b83f:tools/helpers/aerial-rgb-rhi-capture.mjs']);
add('executed-helper-restored-from-c14.mjs', helper);
add('helper-restoration.json', Buffer.from(JSON.stringify({ revision: 'c14a6b83f', sha256: sha(helper),
  scope: 'Committed helper restored after run; later IO fixes did not execute in this capture' })));
const report = await json('probe/aerial-rgb-hdr.json');
const result = await verifyAerialRgbStates(report, name => read('probe/' + name));
const archive = { schema: 1, parents: [], cases: { rhi: { files } }, blobs };
const packed = gzipSync(Buffer.from(JSON.stringify(archive)), { level: 9 });
const manifest = { schema: 1, parents: [], bytes: packed.length, sha256: sha(packed),
  files: Object.keys(files).length, uniqueBlobs: Object.keys(blobs).length,
  sourceBytesMatchPreconstructionHashes: true, evidenceValid: result.evidenceValid, hdrAccepted: result.hdrAccepted,
  promotion: { approved: false, reason: 'Paired cost and final image gates remain open; no default activation' } };
await mkdir(output, { recursive: true });
await writeFile(join(output, 'capture.json.gz'), packed, { flag: 'wx' });
await writeFile(join(output, 'manifest.json'), JSON.stringify(manifest, null, 2), { flag: 'wx' });
console.log(JSON.stringify(manifest));

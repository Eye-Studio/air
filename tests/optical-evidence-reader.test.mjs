import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { createOpticalEvidenceReader } from '../tools/helpers/optical-evidence-reader.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
function pin(file, raw, compressed = false) {
  const stored = compressed ? gzipSync(raw) : raw;
  return { file, compressed, bytes: raw.length, sha256: sha(raw), storedBytes: stored.length, storedSha256: sha(stored) };
}
async function fixture() {
  const temp = await mkdtemp(join(tmpdir(), 'optical-evidence-')), root = join(temp, 'evidence'), directory = join(root, 'a'), sibling = join(root, 'b');
  await mkdir(directory, { recursive: true }); await mkdir(sibling);
  const raw = Buffer.from('retained f32 bytes\0\xff', 'latin1'), code = Buffer.from('fn exact() {}');
  await writeFile(join(directory, 'raw.bin'), raw); await writeFile(join(sibling, 'raw.gz'), gzipSync(raw)); await writeFile(join(sibling, 'source.txt'), code);
  const index = { artifacts: { raw: pin('raw.bin', raw), sibling: pin('../b/raw.gz', raw, true) }, sources: { 'shader.mjs': { file: '../b/source.txt', bytes: code.length, sha256: sha(code) } } };
  const publish = () => writeFile(join(directory, 'index.json'), JSON.stringify(index)); await publish();
  return { temp, root, directory, sibling, index, raw, code, publish, open: () => createOpticalEvidenceReader(directory, { evidenceRoot: root }) };
}
test('authenticates raw, gzip sibling and source bytes; metadata frozen and reads are independent', async () => {
  const f = await fixture(); try {
    const r = await f.open(); assert.deepEqual(await r.readArtifact('raw'), f.raw); assert.deepEqual(await r.readArtifact('sibling'), f.raw);
    assert.deepEqual(await r.readSource('shader.mjs'), f.code); assert.ok(Object.isFrozen(r.index.artifacts.raw));
    (await r.readArtifact('raw')).fill(0); assert.deepEqual(await r.readArtifact('raw'), f.raw);
    r.indexBytes.fill(0); assert.deepEqual(await r.readArtifact('raw'), f.raw);
    await assert.rejects(r.readArtifact('missing')); await assert.rejects(r.readSource('missing'));
  } finally { await rm(f.temp, { recursive: true, force: true }); }
});
test('stored/raw hashes and lengths are independently checked without implicit compression', async () => {
  for (const mutate of [p => { p.bytes++; }, p => { p.storedBytes++; }, p => { p.sha256 = '0'.repeat(64); },
    p => { p.storedSha256 = '0'.repeat(64); }, p => { p.compressed = undefined; }, p => { p.bytes = 2 ** 31; }]) {
    const f = await fixture(); try { mutate(f.index.artifacts.sibling); await f.publish(); const r = await f.open(); await assert.rejects(r.readArtifact('sibling')); }
    finally { await rm(f.temp, { recursive: true, force: true }); }
  }
  const f = await fixture(); try { const r = await f.open(); await writeFile(join(f.directory, 'raw.bin'), 'tampered'); await assert.rejects(r.readArtifact('raw'), /authentication/); }
  finally { await rm(f.temp, { recursive: true, force: true }); }
});
test('absolute paths, schemes and traversal beyond the evidence root fail closed', async () => {
  for (const file of ['../../escape.bin', 'file:///outside', 'https://example.invalid/x']) {
    const f = await fixture(); try { f.index.artifacts.raw.file = file; await f.publish(); const r = await f.open(); await assert.rejects(r.readArtifact('raw')); }
    finally { await rm(f.temp, { recursive: true, force: true }); }
  }
  const f = await fixture(); try {
    f.index.artifacts.raw.file = join(f.sibling, 'source.txt'); await f.publish(); await assert.rejects((await f.open()).readArtifact('raw'));
    await assert.rejects(createOpticalEvidenceReader(f.temp, { evidenceRoot: f.root }), /escapes/);
  } finally { await rm(f.temp, { recursive: true, force: true }); }
});
test('realpath prevents an authenticated sibling symlink from escaping the evidence root', async () => {
  const f = await fixture(); try {
    const outside = join(f.temp, 'outside'); await mkdir(outside); await writeFile(join(outside, 'raw.bin'), f.raw);
    await symlink(outside, join(f.directory, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
    f.index.artifacts.raw.file = 'escape/raw.bin'; await f.publish();
    await assert.rejects((await f.open()).readArtifact('raw'), /escapes/);
    const indexLink = join(f.root, 'linked'); await symlink(outside, indexLink, process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(createOpticalEvidenceReader(indexLink, { evidenceRoot: f.root }), /escapes/);
  } finally { await rm(f.temp, { recursive: true, force: true }); }
});
test('realpath still allows sibling links whose final target is within the evidence root', async () => {
  const f = await fixture(); try {
    await symlink(f.sibling, join(f.directory, 'inside'), process.platform === 'win32' ? 'junction' : 'dir');
    f.index.artifacts.sibling.file = 'inside/raw.gz'; await f.publish();
    assert.deepEqual(await (await f.open()).readArtifact('sibling'), f.raw);
    assert.ok((await readFile(join(f.directory, 'index.json'))).length > 0);
  } finally { await rm(f.temp, { recursive: true, force: true }); }
});

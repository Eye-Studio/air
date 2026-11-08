import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, basename, join, relative, resolve, dirname, sep } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { createOpticalEvidenceReader } from './helpers/optical-evidence-reader.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const LIMIT = 256 * 1024 ** 2;
function nameCheck(name) {
  assert.ok(typeof name === 'string' && name.length && basename(name) === name &&
    !/[\\/:\0]/.test(name) && name !== '.' && name !== '..', 'Safe artifact basename required');
}
/** CPU-only authenticated packaging; no rendering or acceptance promotion. */
export async function run([sharp, reconstruction, output, sharedArchive]) {
  assert.ok([sharp, reconstruction, output].every(p => typeof p === 'string' && isAbsolute(p)));
  let shared, sharedBase, evidenceRoot;
  const sharedCandidates = new Map();
  if (sharedArchive !== undefined) {
    assert.ok(typeof sharedArchive === 'string' && isAbsolute(sharedArchive));
    shared = await createOpticalEvidenceReader(sharedArchive); sharedBase = await realpath(sharedArchive);
    evidenceRoot = await realpath(fileURLToPath(new URL('../docs/evidence/', import.meta.url)));
    const parent = await realpath(dirname(output)), rel = relative(evidenceRoot, parent);
    assert.ok(!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep), 'Shared output must stay inside evidence root');
    for (const [name, pin] of Object.entries(shared.index.artifacts))
      sharedCandidates.set(`${pin.sha256}/${pin.bytes}`, name);
  }
  const entries = []; let total = 0;
  for (const [prefix, directory] of [['sharp', sharp], ['reconstruction', reconstruction]]) {
    const base = await realpath(directory);
    async function load(name) {
      nameCheck(name); const path = await realpath(join(base, name));
      assert.equal(relative(base, path), name, 'Artifact symlink leaves input directory');
      const info = await stat(path); assert.ok(info.isFile() && info.size <= 64 * 1024 ** 2);
      total += info.size; assert.ok(total <= LIMIT, 'Cumulative artifact limit exceeded');
      const bytes = await readFile(path); assert.equal(bytes.length, info.size); return bytes;
    }
    const bytes = await load('report.json'), report = JSON.parse(bytes);
    assert.equal(report.executionPassed, true); assert.equal(report.width, 512); assert.equal(report.height, 320);
    assert.deepEqual(report.errors, []);
    for (const flag of ['qualityAccepted', 'ordinaryAccepted', 'performanceAccepted']) assert.equal(report[flag], false);
    assert.ok(report.pins && !Array.isArray(report.pins));
    entries.push([`${prefix}/report.json`, bytes]);
    for (const [name, pin] of Object.entries(report.pins)) {
      nameCheck(name); assert.notEqual(name, 'report.json');
      assert.ok(Number.isSafeInteger(pin.bytes) && pin.bytes >= 0 && /^[a-f0-9]{64}$/.test(pin.sha256));
      const raw = await load(name); assert.equal(raw.length, pin.bytes, name); assert.equal(sha(raw), pin.sha256, name);
      entries.push([`${prefix}/${name}`, raw]);
    }
  }
  await mkdir(output); await mkdir(join(output, 'blobs'));
  const artifacts = {}, blobs = new Map(); let storedBytes = 0, sharedArtifacts = 0;
  for (const [name, raw] of entries) {
    const hash = sha(raw); let pin = blobs.get(hash);
    const sharedName = sharedCandidates.get(`${hash}/${raw.length}`);
    if (!pin && sharedName !== undefined) {
      const authenticated = await shared.readArtifact(sharedName);
      assert.ok(authenticated.equals(raw), 'Shared raw artifact mismatch');
      const sourcePin = shared.index.artifacts[sharedName];
      const storedPath = await realpath(resolve(sharedBase, sourcePin.file));
      const rel = relative(evidenceRoot, storedPath);
      assert.ok(!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep));
      pin = { ...sourcePin, file: relative(await realpath(output), storedPath).replaceAll('\\', '/') };
      blobs.set(hash, pin);
    }
    if (!pin) {
      const compressed = raw.length > 32768, stored = compressed ? gzipSync(raw, { level: 9 }) : raw;
      const file = `blobs/${hash}${compressed ? '.gz' : '.bin'}`;
      await writeFile(join(output, file), stored, { flag: 'wx' });
      storedBytes += stored.length;
      pin = { file, bytes: raw.length, sha256: hash, storedBytes: stored.length, storedSha256: sha(stored), compressed };
      blobs.set(hash, pin);
    }
    if (pin.file.startsWith('../')) sharedArtifacts++;
    artifacts[name] = { ...pin };
  }
  const index = { format: 'optical-lab-reconstruction-v1', artifacts, rawInputBytes: total,
    uniqueBlobs: blobs.size, storedBlobBytes: storedBytes, sharedArtifacts,
    qualityAccepted: false, ordinaryAccepted: false, performanceAccepted: false,
    packerSha256: sha(await readFile(new URL(import.meta.url))) };
  await writeFile(join(output, 'index.json'), JSON.stringify(index, null, 2), { flag: 'wx' });
  return { artifacts: entries.length, uniqueBlobs: blobs.size, rawInputBytes: total, storedBlobBytes: storedBytes, sharedArtifacts };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exitCode = 1; });

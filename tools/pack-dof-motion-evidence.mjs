import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir, realpath, stat } from 'node:fs/promises';
import { isAbsolute, basename, join, relative, resolve, dirname, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { createOpticalEvidenceReader } from './helpers/optical-evidence-reader.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const INPUT_LIMIT = 512 * 1024 ** 2, OUTPUT_LIMIT = 256 * 1024 ** 2;
function safeName(name) {
  assert.ok(typeof name === 'string' && name.length && basename(name) === name &&
    !/[\\/:\0]/.test(name) && name !== '.' && name !== '..', 'Safe artifact basename required');
}
function contained(root, path) {
  const rel = relative(root, path);
  assert.ok(!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep), 'Evidence root escape');
}
/** Retain historical eager and current deferred executions, not a speedup trial. */
export async function run([eager, deferred, output, sharedArchive]) {
  assert.ok([eager, deferred, output].every(p => typeof p === 'string' && isAbsolute(p)));
  let shared, sharedBase, evidenceRoot;
  const candidates = new Map();
  if (sharedArchive !== undefined) {
    assert.ok(typeof sharedArchive === 'string' && isAbsolute(sharedArchive));
    shared = await createOpticalEvidenceReader(sharedArchive); sharedBase = await realpath(sharedArchive);
    evidenceRoot = await realpath(fileURLToPath(new URL('../docs/evidence/', import.meta.url)));
    contained(evidenceRoot, await realpath(dirname(output)));
    for (const [name, pin] of Object.entries(shared.index.artifacts)) candidates.set(`${pin.sha256}/${pin.bytes}`, name);
  }
  const entries = []; let rawInputBytes = 0;
  for (const [role, directory] of [['eager', eager], ['deferred', deferred]]) {
    const base = await realpath(directory); let roleBytes = 0;
    async function read(name) {
      safeName(name); const path = await realpath(join(base, name)); assert.equal(relative(base, path), name);
      const info = await stat(path); assert.ok(info.isFile() && info.size <= 64 * 1024 ** 2);
      const bytes = await readFile(path); assert.equal(bytes.length, info.size); return bytes;
    }
    const reportBytes = await read('report.json'), report = JSON.parse(reportBytes);
    assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
    assert.equal(report.width, 512); assert.equal(report.height, 320); assert.equal(report.frames, 64);
    assert.equal(report.records.length, 64); assert.equal(Object.keys(report.readbacks).length, 384);
    for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(report[flag], false);
    assert.ok(report.pins && !Array.isArray(report.pins));
    const add = (name, pin) => {
      roleBytes += pin.bytes; rawInputBytes += pin.bytes;
      assert.ok(roleBytes <= OUTPUT_LIMIT, 'Per-run GPU artifact guard exceeded');
      assert.ok(rawInputBytes <= INPUT_LIMIT, 'Cumulative input limit exceeded');
      entries.push({ role, name, pin, read });
    };
    add('report.json', { bytes: reportBytes.length, sha256: sha(reportBytes) });
    for (const [name, pin] of Object.entries(report.pins)) {
      safeName(name); assert.notEqual(name, 'report.json');
      assert.ok(Number.isSafeInteger(pin.bytes) && pin.bytes >= 0 && pin.bytes <= 64 * 1024 ** 2 && /^[a-f0-9]{64}$/.test(pin.sha256));
      const raw = await read(name); assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256);
      add(name, pin);
    }
  }
  await mkdir(output); await mkdir(join(output, 'blobs'));
  const outputReal = await realpath(output), artifacts = {}, blobs = new Map();
  let storedBlobBytes = 0, sharedArtifacts = 0;
  for (const { role, name, pin: original, read } of entries) {
    const raw = await read(name); assert.equal(raw.length, original.bytes); assert.equal(sha(raw), original.sha256);
    let pin = blobs.get(original.sha256);
    const sharedName = candidates.get(`${original.sha256}/${raw.length}`);
    if (!pin && sharedName !== undefined) {
      assert.deepEqual(await shared.readArtifact(sharedName), raw);
      const prior = shared.index.artifacts[sharedName], path = await realpath(resolve(sharedBase, prior.file));
      contained(evidenceRoot, path);
      pin = { ...prior, file: relative(outputReal, path).replaceAll('\\', '/') };
      blobs.set(original.sha256, pin);
    }
    if (!pin) {
      const compressed = raw.length > 32768, stored = compressed ? gzipSync(raw, { level: 9 }) : raw;
      storedBlobBytes += stored.length; assert.ok(storedBlobBytes <= OUTPUT_LIMIT, 'Unique stored output limit exceeded');
      const file = `blobs/${original.sha256}${compressed ? '.gz' : '.bin'}`;
      await writeFile(join(output, file), stored, { flag: 'wx' });
      pin = { file, bytes: raw.length, sha256: original.sha256, compressed, storedBytes: stored.length, storedSha256: sha(stored) };
      blobs.set(original.sha256, pin);
    }
    if (pin.file.startsWith('../')) sharedArtifacts++;
    artifacts[`${role}/${name}`] = { ...pin };
  }
  const index = { format: 'dof-lab-motion-v1', artifacts, rawInputBytes, storedBlobBytes, sharedArtifacts,
    uniqueBlobs: blobs.size, packerSha256: sha(await readFile(new URL(import.meta.url))),
    sourceRoles: { eager: 'historical-driver-analysis-between-frames', deferred: 'current-driver-analysis-after-64-frames' },
    ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false, gpuSpeedupAccepted: false,
    scope: 'Same rendered readbacks under two QA CPU schedules. Not A/B/A, engine gain, measured clock causality, ordinary image acceptance or FPS.' };
  const indexBytes = Buffer.from(JSON.stringify(index, null, 2));
  assert.ok(indexBytes.length < 64 * 1024 ** 2 && storedBlobBytes + indexBytes.length <= OUTPUT_LIMIT);
  await writeFile(join(output, 'index.json'), indexBytes, { flag: 'wx' });
  return { artifacts: entries.length, uniqueBlobs: blobs.size, sharedArtifacts, rawInputBytes,
    storedBytes: storedBlobBytes + indexBytes.length };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).then(r => console.log(JSON.stringify(r))).catch(e => { console.error(e); process.exitCode = 1; });

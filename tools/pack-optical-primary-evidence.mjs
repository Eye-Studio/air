import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { isAbsolute, join, basename, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

const sha = b => createHash('sha256').update(b).digest('hex');
export async function pack([input, shared, output]) {
  assert.ok([input, shared, output].every(isAbsolute));
  const pairBytes = await readFile(join(input, 'report.json')), pair = JSON.parse(pairBytes);
  assert.equal(pair.executionPassed, true); assert.equal(pair.comparison, 'primary');
  assert.deepEqual(pair.sequence, ['tiled', 'view', 'tiled']); assert.equal(pair.comparedReadbacks, 14);
  const sharedIndex = JSON.parse(await readFile(join(shared, 'index.json')));
  assert.equal(sharedIndex.mode, 'optical-wide-support');
  const available = new Map(Object.values(sharedIndex.artifacts).map(pin => [pin.sha256, pin]));
  const artifacts = {}, files = new Map(); let rawBytes = 0, reused = 0;
  async function retain(name, raw) {
    rawBytes += raw.length; assert.ok(rawBytes < 192 * 1024 ** 2);
    const digest = sha(raw), prior = available.get(digest);
    if (prior && prior.bytes === raw.length) {
      const stored = await readFile(join(shared, prior.file));
      assert.equal(stored.length, prior.storedBytes); assert.equal(sha(stored), prior.storedSha256);
      assert.deepEqual(prior.compressed ? gunzipSync(stored) : stored, raw);
      artifacts[name] = { ...prior, file: relative(output, join(shared, prior.file)).replaceAll('\\', '/') };
      reused++; return;
    }
    const compressed = raw.length > 32768 && !name.endsWith('.png');
    const stored = compressed ? gzipSync(raw, { level: 9 }) : raw;
    const file = `blobs/${digest}${compressed ? '.gz' : '.bin'}`;
    files.set(file, stored);
    artifacts[name] = { file, compressed, bytes: raw.length, sha256: digest, storedBytes: stored.length, storedSha256: sha(stored) };
  }
  await retain('paired-report.json', pairBytes);
  for (const name of ['before', 'candidate', 'repeat']) {
    const bytes = await readFile(join(input, name, 'report.json')), report = JSON.parse(bytes);
    assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []);
    assert.deepEqual(report.size, [960, 544]); assert.equal(report.frames, 12);
    assert.equal(report.freshTransport, true); assert.equal(report.retainedHdrInputs, false);
    assert.equal(report.primary, name === 'candidate' ? 'view' : 'tiled');
    assert.equal(report.staticAccumulationAccepted, true); assert.equal(report.afterDispose.retainedBytes, 0);
    for (const key of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(report[key], false);
    await retain(`${name}/report.json`, bytes);
    for (const [key, pin] of Object.entries(report.pins)) {
      assert.equal(basename(key), key); assert.ok(!key.includes('\\'));
      const raw = await readFile(join(input, name, key));
      assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256);
      await retain(`${name}/${key}`, raw);
    }
  }
  const finals = Object.keys(artifacts).filter(name => /^before\/final-.*\.bin$/.test(name));
  assert.equal(finals.length, 7);
  for (const key of finals) for (const phase of ['candidate', 'repeat'])
    assert.equal(artifacts[key].sha256, artifacts[key.replace('before/', phase + '/')].sha256);
  const index = { mode: 'optical-primary-hoist', artifacts, sharedArchive: basename(shared),
    schedulingAccepted: pair.schedulingAccepted, ordinaryAccepted: false, qualityAccepted: false,
    performanceAccepted: false, rawBytes, sharedArtifacts: reused,
    scope: 'Exact primary dispatch hoist cost only, not ordinary bokeh or game FPS.' };
  await mkdir(output); await mkdir(join(output, 'blobs'));
  for (const [file, bytes] of files) await writeFile(join(output, file), bytes, { flag: 'wx' });
  await writeFile(join(output, 'index.json'), JSON.stringify(index, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ artifacts: Object.keys(artifacts).length, reused, rawBytes,
    storedBytes: [...files.values()].reduce((n, b) => n + b.length, 0) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  pack(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });

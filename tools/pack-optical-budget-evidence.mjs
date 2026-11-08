import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, isAbsolute, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
/** Deduplicate identical fresh readbacks/shaders across numeric controls. No
 * renderer execution or speed/quality acceptance is manufactured by packing. */
export async function pack([paired, stages, rejected, output]) {
  assert.ok([paired, stages, rejected, output].every(isAbsolute));
  const rawPair = await readFile(join(paired, 'report.json')), pair = JSON.parse(rawPair);
  assert.equal(pair.executionPassed, true); assert.equal(pair.comparison, 'bindings');
  assert.equal(pair.comparedReadbacks, 14); assert.deepEqual(pair.sequence, ['off', 'on', 'off']);
  const rawRejected = await readFile(join(rejected, 'report.json')), rejection = JSON.parse(rawRejected);
  assert.equal(rejection.executionPassed, true); assert.equal(rejection.schedulingAccepted, false);
  const runs = {}, pending = new Map(), artifacts = {};
  const retain = (name, raw) => {
    const digest = sha(raw), compressed = raw.length > 32768 && !name.endsWith('.png'), file = `blobs/${digest}${compressed ? '.gz' : '.bin'}`;
    const stored = compressed ? gzipSync(raw, { level: 9 }) : raw;
    if (!pending.has(file)) pending.set(file, stored);
    artifacts[name] = { file, compressed, bytes: raw.length, sha256: digest, storedBytes: stored.length, storedSha256: sha(stored) };
  };
  let rawBytes = 0;
  for (const [name, path] of [['before', join(paired, 'before')], ['candidate', join(paired, 'candidate')], ['repeat', join(paired, 'repeat')],
    ['stages', stages], ['rejected-before', join(rejected, 'before')], ['rejected-view', join(rejected, 'view')], ['rejected-repeat', join(rejected, 'repeat')]]) {
    const report = await readFile(join(path, 'report.json')), parsed = JSON.parse(report);
    assert.equal(parsed.executionPassed, true); assert.deepEqual(parsed.size, [960, 544]); assert.equal(parsed.frames, 12);
    assert.equal(parsed.freshTransport, true); assert.equal(parsed.retainedHdrInputs, false); assert.deepEqual(parsed.errors, []);
    assert.equal(parsed.afterDispose.retainedBytes, 0);
    for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(parsed[flag], false);
    retain(`${name}/report.json`, report);
    for (const [key, pin] of Object.entries(parsed.pins)) {
      assert.equal(basename(key), key); assert.ok(!key.includes('\\'));
      const raw = await readFile(join(path, key)); rawBytes += raw.length;
      assert.ok(rawBytes < 384 * 1024 ** 2); assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256);
      retain(`${name}/${key}`, raw);
    }
    runs[name] = { report: `${name}/report.json` };
  }
  retain('paired-report.json', rawPair); retain('rejected-report.json', rawRejected);
  // Prove parity independently rather than trusting the reported comparison.
  const finals = Object.keys(artifacts).filter(name => /^before\/final-.*\.bin$/.test(name));
  assert.equal(finals.length, 7);
  for (const key of finals) for (const next of ['candidate', 'repeat']) assert.equal(artifacts[key].sha256, artifacts[key.replace('before/', next + '/')].sha256);
  const index = { mode: 'optical-budget', artifacts, runs, rawBytes,
    cpuRecordingAccepted: pair.stableCpu && pair.cpuEncodeGain >= .1,
    gpuSpeedAccepted: false, ordinaryAccepted: false, qualityAccepted: false,
    scope: 'Fresh960x544 graph timing, bounded binding reuse CPU result, rejected view-pass cost and wide-aperture static-history failure. Not ordinary game FPS or final optical quality.' };
  await mkdir(output); await mkdir(join(output, 'blobs'));
  for (const [path, bytes] of pending) await writeFile(join(output, path), bytes, { flag: 'wx' });
  await writeFile(join(output, 'index.json'), JSON.stringify(index, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ artifacts: Object.keys(artifacts).length, uniqueFiles: pending.size, rawBytes,
    storedBytes: [...pending.values()].reduce((sum, bytes) => sum + bytes.length, 0), cpuRecordingAccepted: index.cpuRecordingAccepted }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) pack(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });

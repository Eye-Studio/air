import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
const sha = data => createHash('sha256').update(data).digest('hex');
export async function pack([convergence, masks, output]) {
  assert.ok([convergence, masks, output].every(isAbsolute));
  const artifacts = {}, blobs = new Map(), reports = {};
  let rawBytes = 0;
  const retain = (name, data) => {
    const digest = sha(data), compressed = data.length > 32768 && !name.endsWith('.png'), file = `blobs/${digest}${compressed ? '.gz' : '.bin'}`;
    let stored = blobs.get(file);
    if (!stored) { stored = compressed ? gzipSync(data, { level: 9 }) : data; blobs.set(file, stored); }
    artifacts[name] = { file, compressed, bytes: data.length, sha256: digest, storedBytes: stored.length, storedSha256: sha(stored) };
  };
  for (const [name, path] of [['convergence', convergence], ['masks', masks]]) {
    const bytes = await readFile(join(path, 'report.json')), report = JSON.parse(bytes);
    assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []); assert.deepEqual(report.size, [960, 544]);
    assert.equal(report.ordinaryAccepted, false); assert.equal(report.qualityAccepted, false);
    if (name === 'convergence') {
      assert.equal(report.measurement, 'convergence'); assert.equal(report.expectedCount, 11); assert.equal(report.reactivePixels, 0);
      assert.equal(report.staticAccumulationAccepted, true); assert.ok(report.maxMeanError < .0001);
      assert.equal(report.freshTransport, true); assert.equal(report.retainedHdrInputs, false); assert.equal(report.afterDispose.retainedBytes, 0);
    } else assert.equal(report.records.length, 9);
    retain(`${name}/report.json`, bytes); reports[name] = `${name}/report.json`;
    for (const [key, pin] of Object.entries(report.pins)) {
      assert.equal(basename(key), key); assert.ok(!key.includes('\\'));
      const raw = await readFile(join(path, key)); rawBytes += raw.length; assert.ok(rawBytes < 192 * 1024 ** 2);
      assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); retain(`${name}/${key}`, raw);
    }
  }
  const sources = {};
  for (const path of ['engine/render/optical-dilation-plan.mjs', 'engine/render/optical-reactive-plan.mjs', 'engine/render/optical-live-plan.mjs',
    'shaders/webgpu/optical-reactive-steps.mjs', 'shaders/webgpu/optical-reactive-support.mjs', 'rhi/webgpu-optical-reactive.mjs',
    'rhi/webgpu-optical-camera-graph.mjs', 'tools/optical-wide-masks-gpu.mjs', 'tools/optical-live-budget-gpu.mjs']) {
    const bytes = await readFile(new URL('../' + path, import.meta.url)), name = `sources/${path}`;
    retain(name, bytes); sources[path] = name;
  }
  await mkdir(output); await mkdir(join(output, 'blobs'));
  for (const [file, bytes] of blobs) await writeFile(join(output, file), bytes, { flag: 'wx' });
  await writeFile(join(output, 'index.json'), JSON.stringify({ mode: 'optical-wide-support', artifacts, reports, sources,
    ordinaryAccepted: false, qualityAccepted: false, performanceAccepted: false }, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ artifacts: Object.keys(artifacts).length, uniqueFiles: blobs.size, rawBytes, storedBytes: [...blobs.values()].reduce((n, bytes) => n + bytes.length, 0) }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) pack(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });

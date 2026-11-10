import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { summarizeRegionalProfile } from '../tools/helpers/regional-profile.mjs';
import { assertSinglePointReliefPacket, selectReliefSourceCapability } from '../engine/terrain/relief-source-capability.mjs';
import { appendPointLocalStatistics } from '../tools/research/point-local-statistics.mjs';
const sha = b => createHash('sha256').update(b).digest('hex');
const data = await readFile(new URL('../docs/evidence/ordinary-point-cost-qualified-20261110/qualification.zip', import.meta.url));
const baseSha = '29b7c66e89def0b1eceed435f1cd19bdc8b9b7f3254d8f7988e34ea5c1dc981d'; assert.equal(sha(data), baseSha);
const zip = unzipSync(data), index = JSON.parse(Buffer.from(zip['index.json']));
const get = name => { const p = index.entries[name]; assert.ok(p, name); const b = Buffer.from(zip['blobs/' + p.sha256]); assert.equal(b.length, p.bytes); assert.equal(sha(b), p.sha256); return b; };
const logicalBytes = get('probe/scene-18.bin');
const logical = new Float32Array(logicalBytes.buffer, logicalBytes.byteOffset, logicalBytes.length / 4);
test('real point profile retains v3 schema, verified downloaded heights and coherent dense terrain', async () => {
  const owner = JSON.parse(get('owner.json')), report = JSON.parse(get('probe/report.json'));
  assert.equal(owner.passed, true); assert.equal(owner.deadlineExpired, false); assert.equal(owner.code, 0);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []); assert.equal(report.sourceCapability, 'single-point-v3');
  assertSinglePointReliefPacket(logical); assert.equal(selectReliefSourceCapability(logical, { adaptive: true }), 'single-point-v3');
  const fixture = JSON.parse(get('probe/fixture.json'));
  assert.equal(fixture.realdata.pointDetail, true); assert.equal(fixture.realdata.pointStatus.status, 'ready');
  assert.equal(fixture.realdata.grid.spacing, 4); assert.equal(fixture.realdata.grid.cells, 256);
  const request = fixture.realdata.requests.find(r => r.url.endsWith('1072.bin'));
  assert.equal(request.status, 200); assert.equal(request.bytes, 1052676);
  const d = logical[15], start = logical[d + 2] * 4;
  assert.equal(sha(logicalBytes.subarray(start)), request.sha256);
  assert.equal(JSON.parse(get('probe/params.json')).pointSampleFusion, true);
  for (const [name, p] of Object.entries(report.pins)) { const b = get('probe/' + name); assert.equal(b.length, p.bytes); assert.equal(sha(b), p.sha256); }
  const rows = JSON.parse(get('probe/queued-profile.json'));
  const summary = await summarizeRegionalProfile(rows, async name => get('probe/' + name), { samples: 64, warmup: 16, prefix: 'queued-profile' });
  assert.deepEqual(summary, JSON.parse(get('summary.json')).queuedProfile);
  assert.equal(summary.rows[0].groupedMedianMs, 17.760256);
  for (const terrain of ['resident', 'relief-only']) for (const binding of [0, 1, 2, 3, 4, 5, 9]) {
    const first = get(`probe/${terrain}-single-point-v3-0-${binding}.bin`);
    for (const i of [1, 2]) assert.deepEqual(get(`probe/${terrain}-single-point-v3-${i}-${binding}.bin`), first);
    assert.deepEqual(get(`probe/queued-final-${terrain}-${binding}.bin`), first);
  }
});
test('local-statistics GPU capsule links exact inputs and proves real cache participation without frame-cost claims', async () => {
  const raw = await readFile(new URL('../docs/evidence/point-local-statistics-20261110/qualification.zip', import.meta.url));
  assert.equal(sha(raw), '7ba9e402ebf7aaf2990d8c9a0ab60a0f2e6ad7421c35f42eae4e0bb40294632e');
  const capsule = unzipSync(raw), read = name => { assert.ok(capsule[name], name); return Buffer.from(capsule[name]); };
  const report = JSON.parse(read('probe/report.json')), owner = JSON.parse(read('owner.json'));
  assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
  assert.equal(report.passed, true); assert.equal(report.count, 729); assert.deepEqual(report.errors, []);
  assert.equal(JSON.parse(read('linked-inputs.json')).archiveSha256, baseSha);
  const gpu = appendPointLocalStatistics(logical).gpuPacket;
  for (const [name, p] of Object.entries(report.pins)) {
    const b = name === 'logical.bin' ? logicalBytes : name === 'gpu.bin' ? Buffer.from(gpu.buffer) : read('probe/' + name);
    assert.equal(b.length, p.bytes); assert.equal(sha(b), p.sha256);
  }
  const baseline = read('probe/baseline.bin'), cached = read('probe/cached.bin'), mutated = read('probe/mutated.bin');
  assert.deepEqual(cached, baseline); assert.equal(cached.readFloatLE(0), 1); assert.equal(read('probe/invalid.bin').readFloatLE(0), 0);
  let changed = 0; for (let at = 16; at < cached.length; at += 4) if (cached.readUInt32LE(at) !== mutated.readUInt32LE(at)) changed++;
  assert.equal(changed, 576); assert.equal(report.changed, changed);
});

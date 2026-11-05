import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectNativeQueryRecords, publishNativeQueryEvidence } from '../tools/inspect-native-query-counters.mjs';
import { mkdtemp, readFile, writeFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

function fixture() {
  const active = new Uint8Array(64), v = new DataView(active.buffer);
  for (let i = 0; i < 2; i++) {
    v.setUint32(i * 32, 0x41515259, true);
    v.setUint32(i * 32 + 4, i + 1, true);
  }
  const control = active.slice(); control.fill(0, 0, 4);
  return [new Uint8Array(64), active, control, active.slice()];
}
test('native record audit requires cleared reference, one wrong marker and exact recovery', () => {
  const result = inspectNativeQueryRecords(fixture(), 2, 1);
  assert.equal(result[1].summary.channels[0].total, 3);
  assert.equal(result[0].expectedCoverageFailure, true);
  assert.equal(result[2].expectedCoverageFailure, true);
});
test('native record audit rejects stale, missing, saturated or changed control data', () => {
  for (const [repeat, offset, value] of [[0, 4, 1], [2, 36, 4], [3, 4, 9], [1, 32, 0]]) {
    const records = fixture(); records[repeat][offset] = value;
    assert.throws(() => inspectNativeQueryRecords(records, 2, 1));
  }
  const records = fixture(); records[1].fill(255, 4, 8);
  assert.throws(() => inspectNativeQueryRecords(records, 2, 1), /saturation/);
  assert.throws(() => inspectNativeQueryRecords([], 2, 1), /Four/);
});
test('native Buffer and offset views retain unmodified wrong-marker evidence', () => {
  for (const offset of [0, 5]) {
    const records = fixture().map(bytes => {
      const storage = Buffer.alloc(bytes.length + offset + 3, 17);
      storage.set(bytes, offset);
      return storage.subarray(offset, offset + bytes.length);
    });
    const before = records.map(bytes => Buffer.from(bytes));
    const result = inspectNativeQueryRecords(records, 2, 1);
    assert.equal(result[2].expectedCoverageFailure, true);
    for (let i = 0; i < 4; i++) assert.deepEqual(records[i], before[i]);
    assert.equal(records[2].readUInt32LE(0), 0);
    assert.notEqual(result[1].sha256, result[2].sha256);
  }
});
test('exclusive publication preserves existing files and rolls back only newly created artifacts', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'air-query-records-'));
  try {
    const output = path.join(directory, 'summary.json'), records = fixture();
    await writeFile(output, 'existing');
    await assert.rejects(publishNativeQueryEvidence(output, {}, records), { code: 'EEXIST' });
    assert.deepEqual(await readdir(directory), ['summary.json']);
    assert.equal(await readFile(output, 'utf8'), 'existing');
    const second = path.join(directory, 'second.json'), collision = second + '.query-2.bin.gz';
    await writeFile(collision, 'collision');
    await assert.rejects(publishNativeQueryEvidence(second, {}, records), { code: 'EEXIST' });
    assert.deepEqual((await readdir(directory)).sort(), ['second.json.query-2.bin.gz', 'summary.json']);
    assert.equal(await readFile(collision, 'utf8'), 'collision');
    const third = path.join(directory, 'third.json');
    await publishNativeQueryEvidence(third, { complete: true }, records);
    assert.deepEqual(gunzipSync(await readFile(third + '.query-2.bin.gz')), Buffer.from(records[2]));
    assert.deepEqual(JSON.parse(await readFile(third, 'utf8')), { complete: true });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

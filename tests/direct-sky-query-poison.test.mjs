import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { poisonFixture, checkPoisonOutput } from '../tools/direct-sky-query-poison-gpu.mjs';

const bytes = readFileSync(new URL('../docs/evidence/direct-sky-query-poison-20261116.zip', import.meta.url));
const sha = value => createHash('sha256').update(value).digest('hex');
assert.equal(sha(bytes), '85b5bd9029501cc1b163acc65aedf82d105334547bc3f0511f232bc44fe73148');
const files = unzipSync(bytes), index = JSON.parse(Buffer.from(files['index.json']));
for (const [name, pin] of Object.entries(index.pins)) {
  assert.equal(files[name].length, pin.bytes); assert.equal(sha(files[name]), pin.sha256);
}
const output = Buffer.from(files['probe/output.bin']);
test('actual GPU consumer branch rejects stale pending lanes without losing counted reads', () => {
  const owner = JSON.parse(Buffer.from(files['owner.json']));
  assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
  const f = poisonFixture();
  assert.equal(f.source, Buffer.from(files['probe/source.wgsl']).toString());
  assert.deepEqual(Buffer.from(f.input.buffer), Buffer.from(files['probe/input.bin']));
  const report = checkPoisonOutput(f, output);
  assert.equal(report.cases, 156); assert.equal(report.staleReadsPrevented, 26); assert.equal(report.countedReads, 26);
  const raw = JSON.parse(Buffer.from(files['probe/report.json']));
  assert.deepEqual(raw.diagnostics, []); assert.deepEqual(raw.errors, []);
});
test('evidence verifier rejects stale reads, lost live requests and overwritten canaries', () => {
  const f = poisonFixture();
  for (const offset of [16 + 4, f.rows.findIndex(([mask, , state]) => mask === 8191 && state === 1) * 16 + 4, output.length - 4]) {
    const changed = Buffer.from(output); changed.writeUInt32LE((changed.readUInt32LE(offset) ^ 1) >>> 0, offset);
    assert.throws(() => checkPoisonOutput(f, changed));
  }
});
test('first constant-NaN setup failure remains a rejected receipt', () => {
  const owner = JSON.parse(Buffer.from(files['rejected-constant-nan/owner.json']));
  assert.equal(owner.passed, false); assert.equal(owner.code, 1);
  assert.equal(owner.deadlineExpired, false);
});

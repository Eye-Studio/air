import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { inflateSync } from 'three/examples/jsm/libs/fflate.module.js';
import { summarizeSkyResetCost } from '../tools/helpers/direct-sky-reset-cost-summary.mjs';

const zip = readFileSync(new URL('../docs/evidence/direct-sky-reset-cost-20261116.zip', import.meta.url));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
assert.equal(sha(zip), 'f90f292d7f1166b8b5ecc535560ae25fef1329573b9531741b4a538827cc6409');
// This pinned small ZIP uses neither ZIP64 nor encryption. Inflate only entries
// under test instead of retaining all 225MB of scratch in the test process.
const entries = new Map(), end = zip.length - 22;
assert.equal(zip.readUInt32LE(end), 0x06054b50);
let cursor = zip.readUInt32LE(end + 16);
for (let i = 0; i < zip.readUInt16LE(end + 10); i++) {
  assert.equal(zip.readUInt32LE(cursor), 0x02014b50);
  const nameBytes = zip.readUInt16LE(cursor + 28), extra = zip.readUInt16LE(cursor + 30), comment = zip.readUInt16LE(cursor + 32);
  const name = zip.subarray(cursor + 46, cursor + 46 + nameBytes).toString();
  assert.equal(entries.has(name), false);
  entries.set(name, { method: zip.readUInt16LE(cursor + 10), size: zip.readUInt32LE(cursor + 24),
    compressed: zip.readUInt32LE(cursor + 20), offset: zip.readUInt32LE(cursor + 42) });
  cursor += 46 + nameBytes + extra + comment;
}
const raw = name => {
  const entry = entries.get(name); assert.ok(entry, name); assert.ok(entry.size < 32 * 1024 * 1024);
  const start = entry.offset; assert.equal(zip.readUInt32LE(start), 0x04034b50);
  const at = start + 30 + zip.readUInt16LE(start + 26) + zip.readUInt16LE(start + 28);
  const data = zip.subarray(at, at + entry.compressed);
  assert.ok(entry.method === 0 || entry.method === 8);
  const bytes = entry.method === 0 ? data : Buffer.from(inflateSync(data, new Uint8Array(entry.size)));
  assert.equal(bytes.length, entry.size); return bytes;
};
const index = JSON.parse(raw('index.json'));
const read = name => {
  const bytes = raw(name), pin = index.pins[name]; assert.ok(pin);
  assert.equal(bytes.length, pin.bytes); assert.equal(sha(bytes), pin.sha256); return bytes;
};
const json = name => JSON.parse(read(name));

test('actual complete Direct evidence is exact but fails every unchanged cost gate', () => {
  const owner = json('owner.json'); assert.equal(owner.passed, true); assert.equal(owner.code, 0);
  assert.equal(owner.deadlineExpired, false);
  const report = json('probe/report.json'); assert.equal(report.variant, 'directional-sky-reset-cost');
  assert.deepEqual(report.errors, []);
  const records = json('probe/records.json');
  for (const row of records) {
    const ticks = read(`probe/mode-${row.mode}-${row.name}-${row.sample}-timestamps.bin`);
    assert.equal(Number(ticks.readBigUInt64LE(8) - ticks.readBigUInt64LE(0)) / 1e6, row.gpuMs);
  }
  const summary = summarizeSkyResetCost(records);
  assert.deepEqual(summary, json('cost-summary.json'));
  assert.equal(summary.costAccepted, false); assert.ok(summary.modes.every(row => !row.passed));
  assert.equal(summary.ordinaryAccepted, false);
});

test('all 56 retained images match original canonical and have finite F16 radiance', () => {
  const { width, height } = json('probe/report.json');
  for (const mode of [0, .5, 1.5, 2, 2.5, 3, -1]) {
    const reference = read(`probe/mode-${mode}-baseline-0.bin`);
    assert.equal(reference.length, width * height * 8);
    for (let at = 0; at < reference.length; at += 2) {
      const word = reference.readUInt16LE(at);
      assert.notEqual(word & 0x7c00, 0x7c00);
      if (at % 8 === 6) assert.equal(word, 0x3c00);
    }
    for (const role of ['baseline', 'candidate']) for (let sample = 0; sample < 4; sample++)
      assert.deepEqual(read(`probe/mode-${mode}-${role}-${sample}.bin`), reference);
  }
  const witness = json('probe/witnesses.json');
  assert.equal(witness.passed, true); assert.ok(witness.skyPixels > 0 && witness.floorPixels > 0 && witness.housePixels > 0);
});

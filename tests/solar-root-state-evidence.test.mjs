import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { verifySolarWorkEvidence } from '../tools/pack-solar-work-evidence.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const archive = await readFile(new URL('../docs/evidence/current-solar-root-state-20261110/qualification.zip', import.meta.url));
assert.equal(sha(archive), 'fca84f81b4bac9b7e8f61845117755ce97bfe6296d8b69a0e3bffe0285f2c087');
const files = unzipSync(archive), index = JSON.parse(Buffer.from(files['index.json']));
const read = async name => {
  const entry = index.entries[name]; assert.ok(entry, name);
  const bytes = Buffer.from(files['blobs/' + entry.sha256]);
  assert.equal(bytes.length, entry.bytes, name); assert.equal(sha(bytes), entry.sha256, name);
  return bytes;
};

test('actual volume roots exhaust the budget without last-step stagnation and retain physical outputs', async () => {
  const result = await verifySolarWorkEvidence(read);
  assert.deepEqual(result, JSON.parse(Buffer.from(files['summary.json'])));
  assert.equal(result.equalBuffers, 84);
  for (const states of Object.values(result.rootStates)) {
    assert.equal(states.summary.activeEvents, 24);
    assert.equal(states.summary.reasonCounts['interval-miss'], 22);
    assert.equal(states.summary.reasonCounts['iteration-budget'], 2);
    assert.deepEqual(states.noProgressObservations, []);
    assert.deepEqual(states.budgetEvents.map(e => e.pixel), [[350, 273], [412, 251]]);
    for (const e of states.budgetEvents) {
      assert.equal(e.sampleIndex, 0); assert.equal(e.iterationCount, 1024);
      assert.equal(e.flags, 0); assert.equal(e.result, -1);
      assert.ok(e.attemptedT > e.previousT && e.attemptedF > e.previousF);
      assert.ok(e.previousF > 5800 && e.stepT > 1.57 && e.stepT < 1.58);
      assert.equal(e.stepT, e.previousTrace[2]);
      assert.ok(e.attemptedT < e.tExit);
    }
  }
});

test('rehashed root-state lies cannot replace observed termination or counter reconciliation', async () => {
  const name = 'resident-solar-work-0.bin', start = 512 * 320 * 64;
  for (const change of [
    bytes => bytes.writeUInt32LE(8, start + 13 * 4),
    bytes => bytes.writeUInt32LE(1023, start + 14 * 4),
    bytes => bytes.writeUInt32LE(1, start + 29 * 4),
    bytes => bytes.writeFloatLE(0, start + 15 * 4),
  ]) {
    const changed = Buffer.from(await read('probe/' + name)); change(changed);
    const report = JSON.parse(await read('probe/report.json'));
    report.pins[name] = { bytes: changed.length, sha256: sha(changed) };
    await assert.rejects(verifySolarWorkEvidence(key => key === 'probe/' + name ? Promise.resolve(changed)
      : key === 'probe/report.json' ? Promise.resolve(Buffer.from(JSON.stringify(report))) : read(key)));
  }
});

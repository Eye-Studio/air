import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { packOpticalMotionFrame } from '../engine/render/optical-motion-frame.mjs';
import { assertRequalifiedOpticalSource } from './helpers/optical-source-requalification.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
async function archive(name) {
  const root = new URL(`../docs/evidence/${name}/`, import.meta.url), index = JSON.parse(await readFile(new URL('index.json', root)));
  const load = async name => {
    const pin = index.artifacts[name]; assert.ok(pin, name); const url = new URL(pin.file, root);
    assert.ok(url.href.startsWith(new URL('../', root).href));
    const stored = await readFile(url); assert.equal(stored.length, pin.storedBytes); assert.equal(sha(stored), pin.storedSha256);
    const raw = pin.compressed ? gunzipSync(stored) : stored; assert.equal(raw.length, pin.bytes); assert.equal(sha(raw), pin.sha256); return raw;
  };
  return { root, index, load, report: JSON.parse(await load('report.json')) };
}

test('managed character inputs authenticate current owner/shared ABI sources without ordinary optics/FPS claims', async () => {
  for (const mode of ['managed', 'ring']) {
    const a = await archive(`optical-character-inputs-${mode}-20261108`);
    assert.equal(a.report.executionPassed, true); assert.deepEqual(a.report.errors, []);
    for (const flag of ['ordinaryAccepted', 'qualityAccepted', 'performanceAccepted']) assert.equal(a.report[flag], false);
    for (const name of Object.keys(a.index.artifacts)) await a.load(name);
    for (const [path, pin] of Object.entries(a.index.sources)) {
      const saved = await readFile(new URL(pin.file, a.root)), current = await readFile(new URL('../' + path, import.meta.url));
      assert.equal(saved.length, pin.bytes); assert.equal(sha(saved), pin.sha256);
      await assertRequalifiedOpticalSource(path, current, saved);
    }
  }
});

test('actual managed full-mesh optical graph preserves all 105 readbacks and 74 sample hashes', async () => {
  const a = await archive('optical-character-inputs-managed-20261108'), prior = await archive('optical-sparse-dense-20261108');
  assert.equal(a.report.characterInputMode, 'managed'); assert.equal(a.report.frames, 74);
  assert.deepEqual(a.report.records.map(r => r.frame), Array.from({ length: 74 }, (_, i) => i + 1));
  assert.equal(a.report.baselineComparison.byteExactReadbacks, 105); assert.equal(a.report.baselineComparison.sampleFrames, 74);
  const raw = Object.keys(a.index.artifacts).filter(key => /^frame\d+-(sample|guide|normal|motion|mask|mean|display)\.bin$/.test(key));
  assert.equal(raw.length, 105); for (const key of raw) assert.deepEqual(await a.load(key), await prior.load(key));
  assert.deepEqual(a.report.records.map(r => r.sampleSha256), prior.report.records.map(r => r.sampleSha256));
  const owner = a.report.characterInputsBefore;
  assert.equal(owner.slots, 1); assert.equal(owner.bytes, 1925956 + 16); assert.equal(owner.reservedBytes, 3 * owner.bytes);
  assert.equal(owner.lastSubmittedGeneration, 74); assert.equal(owner.submissionValidation, 'not-observed');
  assert.equal(a.report.afterDispose.retainedBytes, 0); assert.equal(a.report.characterInputsAfter.bytes, 0);
});

test('actual concurrent slot consumers read original geometry and policy despite source mutation and later prefix reuse', async () => {
  const a = await archive('optical-character-inputs-ring-20261108');
  assert.deepEqual(a.report.records.map(r => r.generation), [1, 2, 3, 4]);
  assert.equal(a.report.simultaneousSlots, 3); assert.equal(a.report.reusedFirstSlot, true);
  for (const generation of [1, 2, 3, 4]) {
    const actual = await a.load(`frame${generation}-actual.bin`), expected = await a.load(`frame${generation}-expected.bin`);
    assert.equal(actual.length, 128); assert.deepEqual(actual, expected);
    assert.equal(actual.readUInt32LE(0), 0x41504d31); assert.equal(actual.readUInt32LE(4), 1);
    assert.deepEqual([8, 12, 16, 20, 24, 28].map(at => actual.readUInt32LE(at)), [3, 1, 16, 25, 28, generation - 1]);
    for (let i = 0; i < 9; i++) assert.equal(actual.readFloatLE(64 + i * 4), generation * 16 + i * .25);
    assert.deepEqual([100, 104, 108].map(at => actual.readUInt32LE(at)), [0, 1, 2]);
    const topology = actual.readUInt32LE(32), policy = packOpticalMotionFrame({ currentGeneration: generation, previousGeneration: generation - 1,
      topologyId: topology, enabled: generation > 1, staticWorld: true, spheres: true });
    assert.deepEqual(actual.subarray(112), Buffer.from(policy.buffer));
  }
  assert.equal(a.report.beforeOff.slots, 3); assert.equal(a.report.beforeOff.bytes, 384);
  assert.equal(a.report.afterOff.bytes, 0); assert.equal(a.report.afterDispose.bytes, 0);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {summarizeIndirectCostPairs} from '../tools/research/indirect-cost-ablation.mjs';

const root = new URL('../docs/evidence/indirect-cost-ablation-20261109/', import.meta.url);
const read = name => readFile(new URL(name, root));
const report = JSON.parse(await read('report.json'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('actual indirect cost probe retains exact source, scene packets and destructive controls', async () => {
  assert.equal(report.executionPassed, true);
  assert.equal(report.selectedRevision, '09b367617ef7d837e66ba823e34705290c6c4092');
  assert.equal(report.dispatchesPerTimedSpan, 128);
  assert.equal(report.ordinaryAccepted, false); assert.equal(report.performanceAccepted, false);
  assert.deepEqual(report.errors, []);
  for (const [name, pin] of Object.entries(report.pins)) {
    assert.match(name, /^[a-zA-Z0-9_.-]+$/);
    const bytes = await read(name); assert.equal(bytes.length, pin.bytes, name); assert.equal(sha(bytes), pin.sha256, name);
  }
  for (const role of ['flat-atmosphere', 'flat-atmosphere-no-secondary']) {
    assert.deepEqual(await read(role+'-before.bin'), await read(role+'-after.bin'));
    assert.notDeepEqual(await read(role+'-before.bin'), await read(role+'-variant.bin'));
  }
  for (let cohort = 0; cohort < 16; cohort++) {
    const frame = await read('frame-'+cohort+'.bin');
    assert.equal(frame.readFloatLE(3*4), 0);
    assert.equal(frame.readFloatLE(123*4), cohort+1);
  }
});

test('raw timestamps reproduce every pair and both predeclared stationarity gates', async () => {
  const bytes = await read('timestamps.bin'); assert.equal(bytes.length, 192*8);
  const delta = i => {
    const start = bytes.readBigUInt64LE(i*8), end = bytes.readBigUInt64LE((i+1)*8);
    assert.ok(end > start); return Number(end-start)/1e6/128;
  };
  assert.equal(report.pairs.length, 32);
  for (const [i, pair] of report.pairs.entries()) {
    assert.equal(pair.beforeMs, delta(i*6)); assert.equal(pair.variantMs, delta(i*6+2)); assert.equal(pair.afterMs, delta(i*6+4));
    assert.equal(pair.referenceRole, pair.role === 'flat-atmosphere' ? 'canonical' : 'flat-atmosphere');
  }
  assert.deepEqual(summarizeIndirectCostPairs(report.pairs), report.summaries);
  assert.deepEqual(report.summaries.map(s => s.stablePairs), [16,15]);
  assert.ok(report.summaries.every(s => s.timingAccepted && s.referenceTrend < 0.05));
  assert.ok(report.summaries[0].medianRatio > 0.53 && report.summaries[0].medianRatio < 0.56);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyCompactPair} from '../tools/relief-compact-pair-evidence.mjs';
const load = name => loadRocketEvidence(new URL('../docs/evidence/' + name + '/', import.meta.url), []);
const capture = load('relief-compact-paired-20261112');
const read = name => capture.blob(capture.archive.cases.refinement.files[name]);
const reference = name => {const e = load(name); return e.blob(e.archive.cases.field.files['probe/actual.bin']);};
const coarse = reference('relief-field-cover-20261112'), exact = reference('relief-field-gpu-20261112');
const verify = fn => verifyCompactPair(fn, coarse, exact);
const changedReport = change => {
  const report = JSON.parse(read('probe/report.json')); change(report);
  return name => name === 'probe/report.json' ? Buffer.from(JSON.stringify(report)) : read(name);
};
test('actual alternating GPU comparison preserves exact outputs with honest paired timings', () => {
  const result = verify(read); assert.equal(result.pairs.length, 6);
  assert.equal(result.pairs.filter(p => p.ratio < 1).length, 5);
  assert.equal(result.pairs[3].ratio, 1.0357142857142858);
});
test('role/order and report-only timing changes cannot relabel raw comparison', () => {
  assert.throws(() => verify(changedReport(r => {r.samples[0].baselineMode = false;})));
  assert.throws(() => verify(changedReport(r => {r.samples[2].pair = 4;})));
  assert.throws(() => verify(changedReport(r => {r.samples[0].gpuMs.total /= 2;})));
  assert.throws(() => verify(changedReport(r => {r.paired = false;})));
});
test('changed module, raw work or reversed timestamps reject', () => {
  for (const target of ['probe/cover-point.wgsl', 'probe/merged-1.bin', 'probe/timestamps-2.bin']) {
    const bytes = Buffer.from(read(target));
    if (target.endsWith('.wgsl')) bytes[100] ^= 1;
    else if (target.includes('timestamps')) bytes.writeBigUInt64LE(0n, 8);
    else bytes[0] ^= 1;
    assert.throws(() => verify(name => name === target ? bytes : read(name)));
  }
});

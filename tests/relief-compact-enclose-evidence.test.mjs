import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {compactIntervalEnclose} from '../tools/compact-interval-enclose.mjs';
import {checkCoverRefinement} from '../tools/relief-cover-refine-gpu.mjs';
const load = name => loadRocketEvidence(new URL('../docs/evidence/' + name + '/', import.meta.url), []);
const old = load('relief-cover-refine-20261112'), next = load('relief-compact-enclose-20261112');
const blob = (e, name) => e.blob(e.archive.cases.refinement.files['probe/' + name]);
test('actual GPU modules differ only by the proven enclosure substitution', () => {
  for (const family of ['cover', 'exact']) for (const stage of ['radial', 'point', 'parent', 'compose']) {
    const name = `${family}-${stage}.wgsl`;
    assert.equal(blob(next, name).toString(), compactIntervalEnclose(blob(old, name).toString()));
    assert.deepEqual(JSON.parse(blob(next, `${family}-${stage}-diagnostics.json`)), []);
  }
});
test('all actual raw rows retain exact/reference contracts and timestamps match reported totals', () => {
  const exact = load('relief-field-gpu-20261112'), cover = load('relief-field-cover-20261112');
  const ref = e => e.blob(e.archive.cases.field.files['probe/actual.bin']);
  const report = JSON.parse(blob(next, 'report.json'));
  assert.equal(report.compactEnclose, true); assert.equal(report.passed, true);
  assert.equal(report.resourcesDestroyed, 13); assert.deepEqual(report.errors, []);
  assert.equal(report.samples.length, 5);
  for (let i = 0; i < 5; i++) {
    const coarse = blob(next, `coarse-${i}.bin`), merged = blob(next, `merged-${i}.bin`);
    assert.deepEqual(checkCoverRefinement(coarse, merged, ref(cover), ref(exact)), report.samples[i].checked);
    assert.ok(coarse.equals(blob(old, `coarse-${i}.bin`)));
    assert.ok(merged.equals(blob(old, `merged-${i}.bin`)));
    const raw = blob(next, `timestamps-${i}.bin`); assert.equal(raw.length, 160);
    const words = Array.from({length: 20}, (_, k) => raw.readBigUInt64LE(k * 8));
    assert.ok(words[0] > 0n); for (let k = 1; k < 20; k++) assert.ok(words[k] >= words[k - 1]);
    assert.equal(Number(words[19] - words[0]) / 1e6, report.samples[i].gpuMs.total);
  }
  const {selected, skipped} = report.poisonControl, poisoned = blob(next, 'poisoned-merged.bin');
  assert.ok(poisoned.subarray(selected * 96, selected * 96 + 80).equals(ref(exact).subarray(selected * 240, selected * 240 + 80)));
  assert.deepEqual([0, 4].map(offset => poisoned.readFloatLE(skipped * 96 + offset)), [777, 888]);
});

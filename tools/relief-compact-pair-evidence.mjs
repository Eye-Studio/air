import assert from 'node:assert/strict';
import {compactIntervalEnclose} from './compact-interval-enclose.mjs';
import {checkCoverRefinement} from './relief-cover-refine-gpu.mjs';

export function verifyCompactPair(read, coarseReference, exactReference) {
  const report = JSON.parse(read('probe/report.json'));
  const owner = JSON.parse(read('owner.json'));
  assert.equal(owner.passed, true); assert.equal(owner.code, 0); assert.equal(owner.deadlineExpired, false);
  assert.equal(report.paired, true); assert.equal(report.compactEnclose, true);
  assert.equal(report.passed, true); assert.deepEqual(report.errors, []); assert.equal(report.resourcesDestroyed, 13);
  assert.equal(Object.keys(report.pipelines).length, 16); assert.equal(report.samples.length, 12);
  for (const [base, candidate] of [['baselineCover', 'cover'], ['baselineExact', 'exact']]) for (const stage of ['radial', 'point', 'parent', 'compose']) {
    assert.equal(read(`probe/${candidate}-${stage}.wgsl`).toString(), compactIntervalEnclose(read(`probe/${base}-${stage}.wgsl`).toString()));
    for (const family of [base, candidate]) assert.deepEqual(JSON.parse(read(`probe/${family}-${stage}-diagnostics.json`)), []);
  }
  const totals = [], pairs = []; let previous = 0n;
  for (let i = 0; i < 12; i++) {
    const sample = report.samples[i], pair = Math.floor(i / 2), baselineMode = pair % 2 === 0 ? i % 2 === 0 : i % 2 === 1;
    assert.equal(sample.batch, i); assert.equal(sample.pair, pair); assert.equal(sample.baselineMode, baselineMode);
    const coarse = read(`probe/coarse-${i}.bin`), merged = read(`probe/merged-${i}.bin`);
    assert.deepEqual(checkCoverRefinement(coarse, merged, coarseReference, exactReference), sample.checked);
    if (i) {assert.ok(coarse.equals(read('probe/coarse-0.bin'))); assert.ok(merged.equals(read('probe/merged-0.bin')));}
    const raw = read(`probe/timestamps-${i}.bin`); assert.equal(raw.length, 160);
    const t = Array.from({length: 20}, (_, k) => raw.readBigUInt64LE(k * 8));
    assert.ok(t[0] > previous); for (let k = 1; k < 20; k++) assert.ok(t[k] >= t[k - 1]); previous = t[19];
    const total = Number(t[19] - t[0]) / 1e6; assert.ok(total > 0); assert.equal(sample.gpuMs.total, total); totals.push(total);
    if (i % 2) {
      const baseline = report.samples[i - 1].baselineMode ? totals[i - 1] : total;
      const candidate = report.samples[i - 1].baselineMode ? total : totals[i - 1];
      pairs.push({pair, baselineMs: baseline, candidateMs: candidate, ratio: candidate / baseline});
    }
  }
  return {pairs, scope: 'Same-device alternating component samples, including first-use pair; not frame FPS, cold-cache compilation, canonical graph or platform acceptance.'};
}

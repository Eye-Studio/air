import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { analyzeOrdinarySkinCost } from '../tools/ordinary-skin-cost-analysis.mjs';
const prefix = new URL('../docs/evidence/ordinary-earth-skin-', import.meta.url);
const load = suffix => readFileSync(new URL(prefix.href + suffix));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pins = JSON.parse(load('pins-20261105.json'));
const saved = JSON.parse(load('analysis-20261105.json'));
const keys = ['cpu1', 'gpu', 'cpu2'];
const bytes = keys.map(key => gunzipSync(load(key + '-20261105.json.gz')));
const reports = bytes.map(value => JSON.parse(value));
const historicalSources = JSON.parse(gunzipSync(load('sources-20261105.json.gz')));

test('actual ordinary-Earth combined GPU pose does not pass the declared GPU cost guard', () => {
  keys.forEach((key, i) => assert.equal(sha(bytes[i]), pins[key]));
  // Old cost evidence describes these exact archived sources, not today's app.
  assert.deepEqual(Object.keys(historicalSources.sources).sort(), Object.keys(saved.sourceLfSha256).sort());
  for (const [path, hash] of Object.entries(saved.sourceLfSha256)) {
    assert.equal(sha(historicalSources.sources[path]), hash);
  }
  const { sourceLfSha256, ...expected } = saved;
  const result = analyzeOrdinarySkinCost(reports);
  assert.deepEqual(result, expected);
  assert.equal(result.costGatePassed, false);
  assert.deepEqual(result.gates, { cpuMedian: true, gpuMedian: false, gpuP95: false, intervalMedian: true, intervalP95: true });
  assert.deepEqual(result.arms.map(arm => arm.gpu.median), [24.051712, 24.051712, 19.33312]);
  assert.equal(result.arms[1].shadow.count, 0);
  assert.equal(result.arms[1].upload.median, 0);
  assert.equal(result.movingImageAccepted, false);
  assert.equal(result.defaultAccepted, false);
});

test('poisoned actual raw timings and inert candidate execution cannot be accepted', () => {
  for (const edit of [r => { r[1].snapshot.samples.gpuFrame[0] = NaN; },
    r => { r[1].snapshot.samples.cpuTotal.pop(); },
    r => { delete r[1].snapshot.samples.gpuPasses['character skin']; }]) {
    const changed = structuredClone(reports); edit(changed);
    assert.throws(() => analyzeOrdinarySkinCost(changed));
  }
});

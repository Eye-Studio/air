import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { analyzeTerrainPrimaryCost } from '../tools/terrain-primary-cost-analysis.mjs';
import { createTerrainPrimaryCostFixture } from '../tools/terrain-primary-cost-fixture.mjs';
import { createTerrainPrimaryGlobalPacket } from '../tools/terrain-primary-consumer-fixture.mjs';

const base = new URL('../docs/evidence/terrain-primary-cost-', import.meta.url);
const load = suffix => readFileSync(new URL(base.href + suffix));
const input = gunzipSync(load('input-20261105.json.gz'));
const reportBytes = gunzipSync(load('report-20261105.json.gz'));
const original = JSON.parse(reportBytes);
const global = createTerrainPrimaryGlobalPacket();
const pins = JSON.parse(load('pins-20261105.json'));
const manifest = JSON.parse(load('analysis-20261105.json'));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const analyze = report => analyzeTerrainPrimaryCost(report, input, global);

test('actual counter-free total cost rejects the analytic bbox terrain producer', async () => {
  assert.equal(sha(input), pins.input);
  assert.equal(sha(reportBytes), pins.report);
  assert.equal(sha(global), pins.global);
  const fixture = await createTerrainPrimaryCostFixture({ width: 768, height: 432, cells: 256, spacing: 4 });
  assert.equal(JSON.stringify(fixture), input.toString());
  assert.equal(Object.keys(manifest.sourceLfSha256).length, 14);
  for (const [path, hash] of Object.entries(manifest.sourceLfSha256)) {
    assert.equal(sha(readFileSync(new URL('../' + path, import.meta.url), 'utf8').replace(/\r\n/g, '\n')), hash);
  }
  const result = analyze(original);
  const { sourceLfSha256, ...saved } = manifest;
  assert.deepEqual(result, saved);
  assert.equal(result.componentCostGatePassed, false);
  assert.equal(result.objectMetadataChanged, true);
  assert.deepEqual(result.scenarios.map(s => s.baselineMedianMs), [.524288, .458752]);
  assert.deepEqual(result.scenarios.map(s => s.candidateMedianMs), [3.211264, 2.883584]);
  for (const scenario of result.scenarios) {
    assert.equal(scenario.qualityPassed, true);
    assert.equal(scenario.materialBanksExact, true);
    assert.equal(scenario.positivePairs, 0);
    assert.equal(scenario.costPassed, false);
    assert.equal(scenario.timestampQuantumUpperBoundMs, .065536);
  }
  assert.equal(result.wholeFramePerformanceAccepted, false);
  assert.equal(result.ordinarySceneAccepted, false);
});

test('cost receipt rejects missing metrics, timestamps, pairing, source binding and omitted producer', () => {
  for (const edit of [
    r => { delete r.scenarios[0].samples[0].totalMs; },
    r => { r.scenarios[0].samples[0].traceMs = NaN; },
    r => { r.scenarios[0].samples[0].prepassMs = Infinity; },
    r => { r.scenarios[0].samples[0].totalMs += 1; },
    r => { r.scenarios[0].samples[0].timestamps[1] = '0'; },
    r => { r.scenarios[0].samples[0].candidate = true; },
    r => { r.scenarios[0].samples.pop(); },
    r => { r.inputSha256 = '0'.repeat(64); },
    r => { r.queryInstrumentation = true; },
    r => { r.protocol.includesProducer = false; },
    r => { r.finalBytes.producer = 1; },
  ]) {
    const report = structuredClone(original); edit(report);
    assert.throws(() => analyze(report));
  }
});

test('material differences, failed quality and vacuous objects cannot pass', () => {
  for (const edit of [
    r => { r.scenarios[0].quality[1].banks[1].sha256 = '0'.repeat(64); },
    r => { r.scenarios[0].mismatches = 1; },
    r => { r.scenarios[0].quality[1].banks[0] = structuredClone(r.scenarios[0].quality[0].banks[0]); },
    r => { r.scenarios[1].quality[0].banks[2] = structuredClone(r.scenarios[0].quality[0].banks[2]); },
  ]) {
    const report = structuredClone(original); edit(report);
    const result = analyze(report);
    assert.equal(result.componentCostGatePassed, false);
    assert.ok(!result.objectMetadataChanged || result.scenarios.some(s => !s.qualityPassed));
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseNsightRegimes, summarizeNsightRegimes } from '../tools/analyze-nsight-regimes.mjs';
import { verifySkyFirstFusedReadback } from '../tools/verify-sky-query-first-fused-readback.mjs';

const root = new URL('../docs/evidence/nsight-dawn-pass-ranges-20261106/', import.meta.url);
const read = name => gunzipSync(readFileSync(new URL(name + '.gz', root)), { maxOutputLength: 1024 * 1024 });
const json = name => JSON.parse(read(name));

test('actual adjacent PIX capture has eleven graph ranges; explicit pass groups add thirty-eight children', () => {
  const before = parseNsightRegimes(read('adjacent-regimes.tsv').toString('utf8'));
  const after = parseNsightRegimes(read('passes-regimes.tsv').toString('utf8'));
  assert.equal(before.rows.length, 11);
  assert.ok(before.rows.every(row => row.label.split('/').length === 2));
  assert.equal(after.rows.length, 49);
  const parents = after.rows.filter(row => row.label.split('/').length === 2);
  const children = after.rows.filter(row => row.label.split('/').length > 2);
  assert.deepEqual(parents.map(row => row.label), before.rows.map(row => row.label));
  assert.equal(children.length, 38);
  assert.equal(new Set(after.rows.map(row => row.label)).size, 49);
  for (const [graph, passes] of [['reference', ['reference-color']],
    ['candidate', ['first-gather', 'first-root', 'volume-gather', 'volume-root', 'color']],
    ['firstFused', ['first-fused', 'volume-gather', 'volume-root', 'color']]]) {
    assert.deepEqual(children.filter(row => row.label.startsWith(`AirSkyQA/${graph}/`))
      .map(row => row.label.split('/').at(-1)), passes);
  }
});

test('exact raw labels and sampled counter units survive without summing parent and child ranges', () => {
  const summary = summarizeNsightRegimes(read('passes-regimes.tsv').toString('utf8'));
  assert.equal(summary.recordCount, 49);
  assert.equal(summary.labels.length, 49);
  assert.match(summary.pcSamplerPolicy, /not percentages/);
  const first = summary.labels.find(row => row.label === 'AirSkyQA/candidate/AirSkyQA/candidate/first-root');
  const reference = summary.labels.find(row => row.label === 'AirSkyQA/reference/AirSkyQA/reference/reference-color');
  const metric = 'GPUTrace.PCSampler.tpc__warps_issue_stalled_long_scoreboard_pipe_l1tex.avg.per_cycle_elapsed';
  assert.equal(first.metrics[metric].count, 1);
  assert.equal(first.metrics[metric].unweightedArithmeticMean, 6.88378);
  assert.equal(reference.metrics[metric].unweightedArithmeticMean, 1.21842);
});

test('loaded module observations contain the adjacent PIX DLL, without treating PATH as load evidence', () => {
  for (const prefix of ['adjacent', 'passes']) {
    const observed = json(`${prefix}-modules.json`);
    assert.ok(Number.isSafeInteger(observed.pid) && observed.pid > 0);
    assert.equal(observed.modules.length, 3);
    const dawn = observed.modules.find(module => module.ModuleName === 'dawn.node');
    const pix = observed.modules.find(module => module.ModuleName === 'WinPixEventRuntime.dll');
    assert.ok(dawn && pix);
    assert.equal(pix.FileName.replace(/WinPixEventRuntime\.dll$/, 'dawn.node'), dawn.FileName);
    const guard = json(`${prefix}-guard.json`);
    assert.equal(guard.profilerExit, 0);
    assert.equal(guard.runMode, 'nsight-capture');
    assert.equal(guard.clockPolicy, 'unaltered');
    assert.deepEqual(guard.cleanupErrors, []);
    assert.equal(guard.ordinarySceneAccepted, false);
    assert.equal(guard.performanceAccepted, false);
  }
});

test('both marker captures reuse all fourteen exact retained readbacks, not only an asserted color hash', () => {
  const baselineRoot = new URL('../docs/evidence/sky-query-first-fused-20261106/', import.meta.url);
  const baseline = JSON.parse(readFileSync(new URL('report.json', baselineRoot)));
  const buffers = Object.fromEntries(baseline.artifacts.map(a => [a.name,
    gunzipSync(readFileSync(new URL(a.name + '.gz', baselineRoot)), { maxOutputLength: 5 * 1024 * 1024 })]));
  const input = gunzipSync(readFileSync(new URL('../docs/evidence/solar-input-records-20261106/solar-input-vulkan-repeat-00.airrays.gz', import.meta.url)),
    { maxOutputLength: 65 * 1024 * 1024 });
  for (const prefix of ['adjacent', 'passes']) {
    const report = json(`${prefix}-qa-report.json`);
    assert.equal(report.backendLabels, true);
    assert.deepEqual(report.artifacts, baseline.artifacts);
    const checked = verifySkyFirstFusedReadback(report, buffers, input);
    assert.equal(checked.valid, true);
    assert.equal(checked.artifacts, 14);
    assert.equal(checked.positiveRoots, 0, 'fixed sky fixture does not prove positive-root correctness');
    assert.equal(checked.performanceAccepted, false);
  }
});

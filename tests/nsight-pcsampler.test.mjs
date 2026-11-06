import test from 'node:test';
import assert from 'node:assert/strict';
import * as analyzer from '../tools/analyze-nsight-regimes.mjs';

function counters() {
  const ids = analyzer.PC_SAMPLER_METRICS;
  assert.ok(Array.isArray(ids) && ids.length > 0, 'PC_SAMPLER_METRICS must export a nonempty list');
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) {
    assert.equal(typeof id, 'string');
    assert.match(id, /pcsamp/i);
    assert.ok(analyzer.SELECTED_METRICS.includes(id), `${id} must be selected`);
  }
  return ids;
}
const tsv = (ids, rows) => ['flattened_event_name\t' + ids.join('\t'),
  ...rows.map(([label, ...values]) => [label, ...values].join('\t'))].join('\n') + '\n';
const stats = (report, label, id) => report.labels.find(row => row.label === label).metrics[id];

test('PC sampler export contains unique exact selected metric IDs', () => {
  const ids = counters();
  for (const id of ids) assert.equal(analyzer.SELECTED_METRICS.filter(value => value === id).length, 1);
});

test('every PC counter distinguishes valid zero, unavailable cells and absent columns', () => {
  for (const id of counters()) {
    const input = tsv([id], [['Solar', '0'], ['Solar', 'N/A'], ['Solar', ''], ['Solar', '  ']]);
    assert.deepEqual(analyzer.parseNsightRegimes(input).rows.map(row => row.metrics[id]), [0, null, null, null]);
    const report = analyzer.summarizeNsightRegimes(input);
    assert.deepEqual(stats(report, 'Solar', id), {
      available: true, count: 1, missingCount: 3, min: 0, max: 0, unweightedArithmeticMean: 0,
    });
    assert.deepEqual(report.selectedMetrics.find(metric => metric.id === id), { id, available: true });
    const missing = analyzer.summarizeNsightRegimes('flattened_event_name\nSolar\nSolar\n');
    assert.deepEqual(stats(missing, 'Solar', id), {
      available: false, count: 0, missingCount: 2, min: null, max: null, unweightedArithmeticMean: null,
    });
    const unavailable = analyzer.summarizeNsightRegimes(tsv([id], [['Solar', 'N/A'], ['Solar', '']]));
    assert.deepEqual(stats(unavailable, 'Solar', id), {
      available: true, count: 0, missingCount: 2, min: null, max: null, unweightedArithmeticMean: null,
    });
  }
});

test('per-label and per-counter means/counts never pool parent, stages or tile labels', () => {
  const ids = counters();
  const labels = ['Frame / Solar [tile 0]', 'Frame / Expand [tile 0]', 'Frame', 'Frame / Solar [tile 1]', ' Frame / Solar [tile 0] '];
  const row = (label, value) => [label, ...ids.map((_, i) => typeof value === 'number' ? value * (i + 1) : value)];
  const input = tsv(ids, [row(labels[0], 0), row(labels[1], 1000), row(labels[0], 6),
    row(labels[2], 9000), row(labels[0], 'N/A'), row(labels[3], 90), row(labels[4], 12)]);
  const report = analyzer.summarizeNsightRegimes(input);
  assert.equal(report.recordCount, 7);
  assert.deepEqual(report.labels.map(label => [label.label, label.count]),
    [[labels[0], 3], [labels[1], 1], [labels[2], 1], [labels[3], 1], [labels[4], 1]]);
  for (const [i, id] of ids.entries()) {
    assert.deepEqual(stats(report, labels[0], id), {
      available: true, count: 2, missingCount: 1, min: 0, max: 6 * (i + 1), unweightedArithmeticMean: 3 * (i + 1),
    });
    for (const [label, value] of [[labels[1], 1000], [labels[2], 9000], [labels[3], 90], [labels[4], 12]]) {
      assert.equal(stats(report, label, id).unweightedArithmeticMean, value * (i + 1));
    }
  }
  assert.match(report.meanPolicy, /Unweighted arithmetic mean.*no duration weighting or event-time join/);
  assert.match(report.scope, /not whole-frame performance or FPS/);
});

test('each selected PC counter rejects malformed and nonfinite cells with the metric and line', () => {
  const ids = counters();
  for (const [i, id] of ids.entries()) {
    for (const invalid of ['NaN', 'Infinity', '-Infinity', '+Infinity', '1e309', '-1e309', '0x10', '1,000', '5%', '3 cycles', 'null', 'n/a', '--']) {
      const values = ids.map(() => '0'); values[i] = invalid;
      for (const parse of [analyzer.parseNsightRegimes, analyzer.summarizeNsightRegimes]) {
        assert.throws(() => parse(tsv(ids, [['Solar', ...values]])), error => {
          assert.ok(error.message.includes('Line 2: invalid finite numeric metric'));
          assert.ok(error.message.includes(id));
          return true;
        }, `${id}: ${invalid}`);
      }
    }
  }
});

test('exact counter IDs retain explicit metric semantics without percentage or normalization assumptions', () => {
  for (const id of counters()) {
    // IDs carry the export's metric/submetric semantics; the API does not invent units.
    // Values over 100 and fractional values must remain raw, not percentages or shares.
    const report = analyzer.summarizeNsightRegimes(tsv([id], [['Solar', '250'], ['Solar', '.25']]));
    assert.match(report.pcSamplerPolicy, /warps per elapsed cycle, not percentages/);
    assert.match(report.pcSamplerPolicy, /parent and child ranges must not be summed/);
    assert.deepEqual(report.selectedMetrics.find(metric => metric.id === id), { id, available: true });
    assert.deepEqual(stats(report, 'Solar', id), {
      available: true, count: 2, missingCount: 0, min: 0.25, max: 250, unweightedArithmeticMean: 125.125,
    });
    const nearName = analyzer.summarizeNsightRegimes(tsv([`${id}.pct`], [['Solar', 'not numeric']]));
    assert.equal(stats(nearName, 'Solar', id).available, false, 'never infer percentage aliases');
    const withUnits = tsv([id], [['Solar', '10 samples']]);
    assert.throws(() => analyzer.parseNsightRegimes(withUnits), /invalid finite numeric/);
  }
});

test('finite PC counter extremes retain finite unweighted means and independent missing counts', () => {
  for (const id of counters()) {
    const report = analyzer.summarizeNsightRegimes(tsv([id],
      [['Solar', '1e308'], ['Solar', '-1e308'], ['Solar', 'N/A'], ['Expand', 'N/A']]));
    assert.deepEqual(stats(report, 'Solar', id), {
      available: true, count: 2, missingCount: 1, min: -1e308, max: 1e308, unweightedArithmeticMean: 0,
    });
    assert.equal(stats(report, 'Expand', id).count, 0);
    assert.equal(stats(report, 'Expand', id).unweightedArithmeticMean, null);
  }
});

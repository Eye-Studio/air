import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MAX_BYTES, MAX_ROWS, SELECTED_METRICS, parseNsightRegimes, summarizeNsightRegimes } from '../tools/analyze-nsight-regimes.mjs';

const metric = SELECTED_METRICS[0];
const tsv = values => `flattened_event_name\t${metric}\n${values.join('\n')}\n`;

test('preserves full labels and computes per-label numeric summaries', () => {
  const label = '  parent / stage: Solar [tile 0]  ';
  const report = summarizeNsightRegimes(tsv([`${label}\t2`, `${label}\t6`, 'parent / stage: Expand\t1e1']));
  assert.equal(report.recordCount, 3);
  assert.equal(report.labels[0].label, label);
  assert.equal(report.labels[0].count, 2);
  assert.deepEqual(report.labels[0].metrics[metric], {
    available: true, count: 2, missingCount: 0, min: 2, max: 6, unweightedArithmeticMean: 4,
  });
  assert.match(report.meanPolicy, /Unweighted arithmetic mean/);
  assert.match(report.scope, /not whole-frame performance or FPS/);
  assert.equal(report.labels[1].metrics[metric].unweightedArithmeticMean, 10);
});

test('BOM and CRLF are accepted', () => {
  assert.equal(parseNsightRegimes(`\uFEFF${tsv(['full / label\t.5']).replaceAll('\n', '\r\n')}`).rows[0].metrics[metric], 0.5);
});

test('empty and N/A values are null, not zero; absent IDs explicitly unavailable', () => {
  const input = tsv(['label\t', 'label\tN/A', 'label\t0']);
  assert.deepEqual(parseNsightRegimes(input).rows.map(r => r.metrics[metric]), [null, null, 0]);
  const report = summarizeNsightRegimes(input);
  assert.equal(report.labels[0].metrics[metric].count, 1);
  assert.equal(report.labels[0].metrics[metric].missingCount, 2);
  const absent = SELECTED_METRICS[1];
  assert.deepEqual(report.selectedMetrics[1], { id: absent, available: false });
  assert.deepEqual(report.labels[0].metrics[absent], {
    available: false, count: 0, missingCount: 3, min: null, max: null, unweightedArithmeticMean: null,
  });
  assert.equal(summarizeNsightRegimes(tsv(['label\tN/A'])).labels[0].metrics[metric].min, null);
});

test('header-only input is an explicit empty report; missing selected headers are allowed', () => {
  assert.equal(summarizeNsightRegimes(`flattened_event_name\t${metric}\n`).recordCount, 0);
  const report = summarizeNsightRegimes('flattened_event_name\nlabel\n');
  assert.ok(report.selectedMetrics.every(m => !m.available));
});

test('rejects malformed input, missing/duplicate/empty headers and wrong column counts', () => {
  for (const input of ['', '\uFEFF', '\n', 'event_text\ttime_ms\nx\t1',
    'flattened_event_name\t\nx\t1', `flattened_event_name\t${metric}\t${metric}\nx\t1\t2`,
    'flattened_event_name\tunused\tunused\nx\t1\t2',
    tsv(['x']), tsv(['x\t1\textra']), tsv(['\t1']), tsv([' \t1']), tsv(['x\t1', ''])]) {
    assert.throws(() => parseNsightRegimes(input), Error, input);
  }
  assert.throws(() => parseNsightRegimes(null), TypeError);
});

test('rejects nonfinite and malformed selected numeric cells', () => {
  for (const value of ['NaN', 'Infinity', '-Infinity', '1e999', '0x10', '1,000', '1ms', 'null', 'n/a']) {
    assert.throws(() => parseNsightRegimes(tsv([`label\t${value}`])), /invalid finite numeric/);
  }
});

test('selects exact IDs, never approximate metric names', () => {
  const report = summarizeNsightRegimes(`flattened_event_name\t${metric}.other\nlabel\tnot numeric\n`);
  assert.equal(report.selectedMetrics[0].available, false);
});

test('all selected metrics are validated and summarized', () => {
  const input = `flattened_event_name\t${SELECTED_METRICS.join('\t')}\na\t${SELECTED_METRICS.map((_, i) => i + 1).join('\t')}\n`;
  const report = summarizeNsightRegimes(input);
  for (const [i, id] of SELECTED_METRICS.entries()) {
    assert.equal(report.labels[0].metrics[id].unweightedArithmeticMean, i + 1);
    assert.throws(() => parseNsightRegimes(input.split('\n').map((line, n) => {
      if (n !== 1) return line;
      const cells = line.split('\t'); cells[i + 1] = 'Infinity'; return cells.join('\t');
    }).join('\n')), /invalid finite numeric/);
  }
});

test('finite extreme inputs do not overflow the unweighted mean', () => {
  const report = summarizeNsightRegimes(tsv(['x\t1e308', 'x\t-1e308']));
  assert.equal(report.labels[0].metrics[metric].unweightedArithmeticMean, 0);
});

test('bounds UTF-8 bytes and data-row count', () => {
  assert.throws(() => parseNsightRegimes('x'.repeat(MAX_BYTES + 1)), /16 MiB/);
  assert.throws(() => parseNsightRegimes('\u00e9'.repeat(MAX_BYTES / 2 + 1)), /16 MiB/);
  assert.throws(() => parseNsightRegimes(`flattened_event_name\n${'x\n'.repeat(MAX_ROWS + 1)}`), /100000/);
  assert.equal(parseNsightRegimes(`flattened_event_name\n${'x\n'.repeat(MAX_ROWS)}`).rows.length, MAX_ROWS);
});

test('CLI requires exactly one input and fails without JSON on error', () => {
  const script = fileURLToPath(new URL('../tools/analyze-nsight-regimes.mjs', import.meta.url));
  for (const args of [[], ['one', 'two']]) {
    const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /Usage:/);
  }
});

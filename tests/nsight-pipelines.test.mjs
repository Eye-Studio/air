import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseNsightPipelines, readNsightPipelines, MAX_BYTES, MAX_ROWS }
  from '../tools/analyze-nsight-pipelines.mjs';

const header = ['Type', '', 'Name', 'Hash', 'Correlation', 'File Name',
  'Samples', '# Warp', '# Reg', 'Smem', 'CTA Dim'];
const row = ['Compute', '', 'main', '0x123', 'Unknown HL/SPIRV', 'expand',
  '0.25', '24', '80', '8448', '<8, 8, 1>'];
const encode = fields => fields.map(v => /[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v).join(',');
const csv = (r = row, h = header) => `${encode(h)}\r\n${encode(r)}\r\n`;

test('verified prefix, escaped quotes, quoted CRLF, BOM and unsupported tail', () => {
  const r = [...row]; r[5] = '__proto__';
  const result = parseNsightPipelines(`\uFEFF${csv([...r, 'a"b\r\nc'], [...header, 'unsupported', 'extra'])}`);
  const record = result.records[0];
  assert.equal(record.stage, '__proto__');
  assert.equal(record.type, 'Compute');
  assert.equal(record.name, 'main');
  assert.match(result.scope, /not whole-scene FPS/);
  assert.match(result.samplePolicy, /not wall-time shares/);
  assert.match(result.resourcePolicy, /not measured occupancy, spills/);
  assert.equal(record.sampleFraction, 0.25);
  assert.deepEqual(record.workgroup, [8, 8, 1]);
  assert.deepEqual(record.rawTail, ['a"b\r\nc']);
  assert.equal(record.unsupportedTailMapped, false);
  assert.deepEqual(record.anomalies.map(a => a.kind), ['unsupported-tail', 'column-count-mismatch']);
  assert.equal(record.headerCount, 13);
  assert.equal(record.dataCount, 12);
  assert.equal({}.polluted, undefined);
});

test('equal field counts do not authorize tail mapping', () => {
  const record = parseNsightPipelines(csv([...row, 'WAIT'], [...header, 'percentage'])).records[0];
  assert.deepEqual(record.rawTail, ['WAIT']);
  assert.deepEqual(record.anomalies, [{ kind: 'unsupported-tail', prefixColumns: 11 }]);
  assert.equal(record.unsupportedTailMapped, false);
});

test('zero is distinct from placeholder', () => {
  const zero = [...row]; zero.splice(6, 4, '0', '0', '0', '0');
  const z = parseNsightPipelines(csv(zero)).records[0];
  for (const key of ['sampleFraction', 'warpLimit', 'registersPerThread', 'sharedBytes']) assert.equal(z[key], 0);
  const missing = [...row]; missing.splice(6, 5, '--', '--', '--', '--', '--');
  const m = parseNsightPipelines(csv(missing)).records[0];
  for (const key of ['sampleFraction', 'warpLimit', 'registersPerThread', 'sharedBytes', 'workgroup']) assert.equal(m[key], null);
});

test('reject invalid numbers, counts and CTA', () => {
  for (const [index, values] of [[6, ['NaN', 'Infinity', '1.01', '-0.1', '', ' 0.5', '1x', '1e999']],
    [7, ['-1', '1.5', '9007199254740992']], [8, ['NaN']], [9, ['-1']],
    [10, ['<0, 8, 1>', '<8.5, 8, 1>', '<8, 8>', '<8, 8, 1>junk', '<9007199254740992, 8, 1>']]]) {
    for (const value of values) {
      const r = [...row]; r[index] = value;
      assert.throws(() => parseNsightPipelines(csv(r)), undefined, `${index}: ${value}`);
    }
  }
});

test('reject malformed CSV and unknown or reordered headers', () => {
  for (const value of ['"unclosed', 'plain"quote', '"closed"junk']) {
    assert.throws(() => parseNsightPipelines(`${encode(header)}\n${value}`));
  }
  const reordered = [...header]; [reordered[7], reordered[8]] = [reordered[8], reordered[7]];
  assert.throws(() => parseNsightPipelines(csv(row, reordered)), /header layout/);
  assert.throws(() => parseNsightPipelines(csv(row, ['Other', ...header.slice(1)])), /header layout/);
  assert.throws(() => parseNsightPipelines(csv(row.slice(0, 10))), /incomplete prefix/);
});

test('enforce byte and row bounds', () => {
  assert.throws(() => parseNsightPipelines('x'.repeat(MAX_BYTES + 1)), /at most/);
  assert.equal(parseNsightPipelines(`${encode(header)}\n${`${encode(row)}\n`.repeat(MAX_ROWS - 1)}`).records.length, MAX_ROWS - 1);
  assert.throws(() => parseNsightPipelines(`${encode(header)}\n${`${encode(row)}\n`.repeat(MAX_ROWS)}`), /rows/);
});

test('file reader rejects invalid UTF-8 and oversized files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nsight-pipelines-'));
  try {
    const path = join(dir, 'input.csv');
    await writeFile(path, Buffer.from([0xc3, 0x28]));
    await assert.rejects(readNsightPipelines(path), /encoded data|encoding/i);
    await writeFile(path, Buffer.alloc(MAX_BYTES + 1));
    await assert.rejects(readNsightPipelines(path), /4 MiB/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('actual Nsight fixture retains six records and explicit tail anomalies', async () => {
  const path = new URL('../docs/evidence/nsight-short-shaders-20261106/shader-pipelines.csv', import.meta.url);
  const result = await readNsightPipelines(path);
  assert.deepEqual(result.headerPrefix, header);
  assert.equal(result.rawHeaderTail.length, 32);
  assert.equal(result.records.length, 6);
  assert.equal(result.records[2].type, 'Unattributed');
  assert.deepEqual(result.records.map(r => r.dataCount), [43, 43, 42, 43, 43, 43]);
  assert.deepEqual(result.records.map(r => r.rawTail.length), [32, 32, 31, 32, 32, 32]);
  assert.deepEqual(result.records.map(r => [r.stage, r.registersPerThread, r.warpLimit]), [
    ['specularExpand', 80, 24], ['specularSolarLighting', 96, 20], ['--', null, null],
    ['specularPrepare', 50, 32], ['specularCompose', 39, 32], ['specularLighting', 96, 20],
  ]);
  for (const r of result.records) {
    assert.equal(r.unsupportedTailMapped, false);
    assert.deepEqual(r.anomalies[0], { kind: 'unsupported-tail', prefixColumns: 11 });
    assert.equal(r.headerCount, 43);
  }
  assert.deepEqual(result.records.map(r => r.anomalies.length), [1, 1, 2, 1, 1, 1]);
  assert.deepEqual(result.records[2].anomalies[1], {
    kind: 'column-count-mismatch', headerCount: 43, dataCount: 42,
  });
});

test('post-wrap pipeline fixture preserves static resources and unmapped tails', async () => {
  const path = new URL('../docs/evidence/nsight-post-wrap-20261106/shader-pipelines.csv', import.meta.url);
  const result = await readNsightPipelines(path);
  assert.deepEqual(result.records.map(r => [r.stage, r.registersPerThread, r.warpLimit]), [
    ['--', null, null], ['specularPrepare', 50, 32], ['specularExpand', 80, 24],
    ['specularSolarLighting', 96, 20], ['specularCompose', 39, 32], ['specularLighting', 96, 20],
  ]);
  assert.deepEqual(result.records.map(r => r.dataCount), [42, 43, 43, 43, 43, 43]);
  for (const r of result.records) assert.equal(r.unsupportedTailMapped, false);
});

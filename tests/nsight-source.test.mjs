import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseBoundedCSV } from '../tools/bounded-csv.mjs';
import { parseNsightSource, readNsightSource, SOURCE_HEADER, MAX_BYTES, MAX_ROWS, MAX_GZIP_BYTES }
  from '../tools/analyze-nsight-source.mjs';

const encode = fields => fields.map(value => /[",\r\n]/.test(value)
  ? `"${value.replaceAll('"', '""')}"` : value).join(',');
const metadata = ['', 'test.spv (abc)', ...Array(8).fill('')];
const row = (source, samples = '', number = '1') => [number, source, samples, ...Array(10).fill('')];
const csv = (rows = [], meta = metadata, header = SOURCE_HEADER) =>
  [header, meta, ...rows].map(encode).join('\r\n') + '\r\n';
const fixture = new URL('../docs/evidence/nsight-short-shaders-20261106/expand-source.csv.gz', import.meta.url);
function conserved(result) {
  const total = result.records.reduce((n, r) => n + r.samples, 0);
  assert.equal(result.totalSamples, total);
  assert.equal(result.sampleBearingRows, result.records.filter(r => r.samples > 0).length);
  for (const groups of [result.byFunction, result.byOp, result.byFunctionOp]) {
    assert.equal(groups.reduce((n, r) => n + r.samples, 0), total);
    assert.equal(groups.reduce((n, r) => n + r.sampleBearingRows, 0), result.sampleBearingRows);
  }
}

test('strict shared CSV handles BOM, quoted multiline CRLF and escaped quotes', () => {
  const source = '; "quote\\\"and,comma"\r\nnot an instruction';
  const parsed = parseNsightSource('\uFEFF' + csv([row(source)]));
  assert.equal(parsed.records[0].sourceText, source);
  assert.equal(parsed.records[0].sourceLine, 1);
  assert.equal(parsed.totalRows, 3);
  assert.equal(parsed.totalSamples, 0);
  conserved(parsed);
});

test('associates OpName IDs, OpFunction and preceding OpLine, resetting on boundaries', () => {
  const sources = [
    ['OpName %f "friendly"'],
    ['%a = OpIAdd %int %x %y', '1'],
    ['OpLine %file 99 2'],
    ['%f = OpFunction %void None %type'],
    ['%b = OpIAdd %int %x %y', '2'],
    ['OpLine %file 40 7'],
    ['%c = OpSRem %int %x %y', '3'],
    ['OpNoLine'],
    ['%d = OpIAdd %int %x %y', '4'],
    ['OpLine %unknownFile 42 0'],
    ['%e = OpSRem %int %x %y', '5'],
    ['OpFunctionEnd'],
    ['%outside = OpIAdd %int %x %y', '6'],
    ['%unknown = OpFunction %void None %type'],
    ['%g = OpSRem %int %x %y', '7'],
    ['OpLine %file 100 4'],
    ['%h = OpSRem %int %x %y', '8'],
    // A new function must reset even if a previous FunctionEnd is missing.
    ['%f = OpFunction %void None %type'],
    ['%i = OpIAdd %int %x %y', '9'],
    ['unrecognized sampled text', '10'],
    ['OpFunctionEnd', '11'],
  ];
  const result = parseNsightSource(csv(sources.map(([s, n], i) => row(s, n, String(i + 1)))));
  const sampled = result.records.filter(r => r.samples);
  assert.deepEqual(sampled.map(r => r.functionId), [null, '%f', '%f', '%f', '%f', null, '%unknown', '%unknown', '%f', '%f', null]);
  assert.deepEqual(sampled.map(r => r.assembledWGSLLine), [null, null, 40, null, 42, null, null, 100, null, null, null]);
  assert.equal(sampled[2].functionName, 'friendly');
  assert.equal(sampled[4].wgslFileId, '%unknownFile');
  assert.equal(sampled[4].wgslColumn, 0);
  assert.equal(sampled[6].functionName, null, 'Do not infer names from readable IDs');
  assert.equal(sampled[9].op, null);
  assert.equal(result.unassignedFunctionSamples, 1 + 6 + 7 + 8 + 11);
  assert.equal(result.unassignedLineSamples, 1 + 2 + 4 + 6 + 7 + 9 + 10 + 11);
  assert.match(result.linePolicy, /assembledWGSLLine.*not a JavaScript/);
  assert.match(result.scope, /not GPU time, causal cost/);
  assert.match(result.associationPolicy, /not SPIR-V validation.*may overlap/);
  conserved(result);
});

test('OpName lookup is two-pass, supports quoted escapes and never guesses ambiguous aliases', () => {
  const result = parseNsightSource(csv([
    row('%f = OpFunction %void None %type'), row('OpReturn', '5'), row('OpFunctionEnd'),
    row('OpName %f "a\\\"b"'), row('OpName %f "a\\\"b"'),
    row('OpName %g "first"'), row('OpName %g "second"'),
    row('%g = OpFunction %void None %type'), row('OpReturn', '7'),
    row('OpName %__proto__ "__proto__"'), row('%__proto__ = OpFunction %void None %type'), row('OpReturn', '3'),
  ]));
  assert.equal(result.records[1].functionName, 'a"b');
  assert.equal(result.records[8].functionName, null);
  assert.deepEqual(result.ambiguousNames, [{ id: '%g', names: ['first', 'second'] }]);
  assert.equal(result.records[11].functionName, '__proto__');
  assert.equal({}.polluted, undefined);
  conserved(result);
});

test('empty exported cells mean no samples, but unavailable markers never become zero', () => {
  const result = parseNsightSource(csv(['', '0', '42'].map(n => row('OpReturn', n))));
  assert.deepEqual(result.records.map(r => r.samples), [0, 0, 42]);
  for (const marker of ['--', 'N/A']) {
    assert.throws(() => parseNsightSource(csv([row('OpReturn', marker)])), /Invalid Samples/);
  }
  assert.equal(result.sampleBearingRows, 1);
  assert.equal(result.unassignedFunctionSamples, 42);
  conserved(result);
});

test('reject malformed CSV, wrong headers, incomplete records and multisection ambiguity', () => {
  for (const value of ['"unclosed', 'plain"quote', '"closed"junk']) {
    assert.throws(() => parseNsightSource(encode(SOURCE_HEADER) + '\n' + value));
  }
  for (const header of [SOURCE_HEADER.slice(1), [...SOURCE_HEADER, 'extra'], [...SOURCE_HEADER].reverse()]) {
    assert.throws(() => parseNsightSource(csv([], metadata, header)), /header layout/);
  }
  assert.throws(() => parseNsightSource(csv([row('OpReturn').slice(0, 12)])), /13 fields/);
  assert.throws(() => parseNsightSource(csv([[...row('OpReturn'), 'extra']])), /13 fields/);
  assert.throws(() => parseNsightSource(csv([metadata])), /Multiple shader sections/);
  assert.throws(() => parseNsightSource(csv([SOURCE_HEADER])), /Invalid source line/);
  assert.throws(() => parseNsightSource(csv([], row('OpReturn'))), /metadata row/);
  for (const n of ['0', '1', '--']) {
    const meta = [...metadata]; meta[2] = n;
    assert.throws(() => parseNsightSource(csv([], meta)), /without samples/);
  }
  assert.throws(() => parseNsightSource(csv([], ['', '', ...Array(8).fill('')])), /metadata row/);
  // The shorthand 9-field section and fully padded section are also unambiguous.
  for (const size of [9, 10, 13]) assert.equal(parseNsightSource(csv([], ['', 'one.spv', ...Array(size - 2).fill('')])).metadata.fieldCount, size);
});

test('reject invalid sample/line numbers, safe-integer sum overflow and malformed debug operations', () => {
  for (const value of ['NaN', 'Infinity', '-1', '1.5', '1e2', ' 1', '1x', '9007199254740992']) {
    assert.throws(() => parseNsightSource(csv([row('OpReturn', value)])), /Invalid Samples/);
  }
  for (const value of ['', '0', '-1', '1.1', '1e2', '9007199254740992']) {
    assert.throws(() => parseNsightSource(csv([row('OpReturn', '', value)])), /source line|sections/);
  }
  assert.throws(() => parseNsightSource(csv([row('OpReturn', '9007199254740991'), row('OpReturn', '1')])), /total exceeds/);
  for (const value of ['OpLine %f 0 1', 'OpLine %f 1 -1', 'OpLine %f 9007199254740992 0',
    'OpLine %f 1 0 trailing', 'OpFunction %void', 'OpName %f no-quotes']) {
    assert.throws(() => parseNsightSource(csv([row(value)])), /Malformed|Invalid OpLine/);
  }
});

test('source byte/row and shared CSV limits are enforced exactly', () => {
  assert.throws(() => parseNsightSource('x'.repeat(MAX_BYTES + 1)), /at most/);
  assert.throws(() => parseNsightSource('é'.repeat(MAX_BYTES / 2 + 1)), /at most/);
  const prefix = csv(), line = encode(row('')) + '\n';
  assert.equal(parseNsightSource(prefix + line.repeat(MAX_ROWS - 2)).totalRows, MAX_ROWS);
  assert.throws(() => parseNsightSource(prefix + line.repeat(MAX_ROWS - 1)), /100000 rows/);
  assert.deepEqual(parseBoundedCSV('a,b\r\n"c\r\nd","e""f"', { maxBytes: 40, maxRows: 2 }), [['a', 'b'], ['c\r\nd', 'e"f']]);
  for (const limits of [{ maxBytes: 0, maxRows: 1 }, { maxBytes: 1, maxRows: Infinity }]) {
    assert.throws(() => parseBoundedCSV('', limits), /safe CSV limits/);
  }
});

test('file reader bounds raw/compressed files and gzip expansion, rejects invalid UTF-8', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nsight-source-'));
  try {
    const plain = join(dir, 'input.csv'), zipped = join(dir, 'input.csv.gz');
    await writeFile(plain, csv([row('OpReturn', '9')]));
    await writeFile(zipped, gzipSync(csv([row('OpReturn', '9')])));
    assert.deepEqual(await readNsightSource(zipped), await readNsightSource(plain));
    await writeFile(plain, Buffer.from([0xc3, 0x28]));
    await assert.rejects(readNsightSource(plain), /encoded data|encoding/i);
    await writeFile(zipped, gzipSync(Buffer.from([0xc3, 0x28])));
    await assert.rejects(readNsightSource(zipped), /encoded data|encoding/i);
    await writeFile(plain, Buffer.alloc(MAX_BYTES + 1));
    await assert.rejects(readNsightSource(plain), /byte limit/);
    await writeFile(zipped, Buffer.alloc(MAX_GZIP_BYTES + 1));
    await assert.rejects(readNsightSource(zipped), /byte limit/);
    await writeFile(zipped, gzipSync(Buffer.alloc(MAX_BYTES + 1)));
    await assert.rejects(readNsightSource(zipped), /larger|length|size/i);
    await writeFile(zipped, Buffer.from('not gzip'));
    await assert.rejects(readNsightSource(zipped), /header|gzip/i);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('tracked Expand fixture reproduces function/op samples and assembled-WGSL locations', async () => {
  const result = await readNsightSource(fixture);
  assert.equal(result.metadata.shader, 'comp.10000.spv (6ad19d915da98d8d)');
  assert.equal(result.metadata.fieldCount, 10);
  assert.equal(result.sourceRows, 16780);
  assert.equal(result.totalRows, 16782);
  assert.equal(result.sampleBearingRows, 1453);
  assert.equal(result.totalSamples, 743266);
  const samples = name => result.byFunction.find(r => r.functionName === name).samples;
  assert.equal(samples('globalReliefWrapX'), 108323);
  assert.equal(samples('parentERPDirectionalTrace'), 90727);
  assert.equal(samples('pointFusionLocalTrace'), 66772);
  const rem = result.byFunctionOp.find(r => r.functionName === 'globalReliefWrapX' && r.op === 'OpSRem');
  assert.equal(rem.samples, 104288);
  assert.equal(rem.sampleBearingRows, 2);
  assert.deepEqual(result.topRows.slice(0, 2).map(r => [r.sourceLine, r.assembledWGSLLine, r.samples]),
    [[5434, 320, 71399], [5429, 319, 32889]]);
  assert.equal(result.unassignedFunctionSamples, 0);
  assert.equal(result.unassignedLineSamples, 0);
  conserved(result);
});

test('CLI emits reproducible summary without dumping all source rows', () => {
  const script = fileURLToPath(new URL('../tools/analyze-nsight-source.mjs', import.meta.url));
  const output = execFileSync(process.execPath, [script, fileURLToPath(fixture)], { encoding: 'utf8' });
  const summary = JSON.parse(output);
  assert.equal(summary.totalSamples, 743266);
  assert.equal(summary.records, undefined);
  assert.equal(summary.topRows.length, 20);
  assert.match(summary.scope, /not GPU time/);
  assert.equal(execFileSync(process.execPath, [script, fileURLToPath(fixture)], { encoding: 'utf8' }), output);
});

test('post-wrap Expand and Solar fixtures conserve current samples without sampled remainder', async () => {
  for (const [stage, shader, rows, total, wrap] of [
    ['expand', '1fce5f58785fc6fe', 16837, 795742, 43298],
    ['solar', 'eb9ab171739a290f', 14562, 696195, 35414],
  ]) {
    const path = new URL(`../docs/evidence/nsight-post-wrap-20261106/${stage}-source.csv.gz`, import.meta.url);
    const result = await readNsightSource(path);
    assert.equal(result.metadata.shader, `comp.10000.spv (${shader})`);
    assert.equal(result.sourceRows, rows);
    assert.equal(result.totalSamples, total);
    assert.equal(result.unassignedFunctionSamples, 0);
    assert.equal(result.unassignedLineSamples, 0);
    const group = result.byFunction.find(r => r.functionName === 'globalReliefWrapX');
    assert.equal(group.samples, wrap);
    // The fallback still exists; lack of samples is not proof it never executes.
    const remainder = result.records.filter(r => r.functionName === 'globalReliefWrapX' && r.op === 'OpSRem');
    assert.equal(remainder.length, 2);
    assert.equal(remainder.reduce((sum, r) => sum + r.samples, 0), 0);
    conserved(result);
  }
});

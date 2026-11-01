import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { analyzeParentCallerReport } from '../tools/candidates/parent-caller-analysis.mjs';

const hash = s => createHash('sha256').update(s).digest('hex');
const word = n => new Uint32Array(new Float32Array([n]).buffer)[0];
function inputs(rows = [[-1, 0, -1, 1, 0, 7, 0, 1234]]) {
  const fixture = { schema: 1, code: 'baseline', comparisonCode: 'candidate', outputBytes: rows.length * 32,
    completion: { strideWords: 8, offsetWords: 7, value: 1150959616 } };
  const receipt = { schema: 1, count: rows.length,
    queries: rows.map(row => ({ caller: row[4], index: row[5] })),
    fixtureSHA256: hash(JSON.stringify(fixture)), codeSHA256: hash(fixture.code),
    comparisonCodeSHA256: hash(fixture.comparisonCode), scope: 'synthetic test' };
  const words = rows.flat().map(word);
  const report = { schema: 1, status: 'PASS', errors: [], completionRecords: rows.length,
    words, comparisonWords: [...words] };
  return { report, receipt, fixture };
}
const run = a => analyzeParentCallerReport(a.report, a.receipt, a.fixture);

test('exact numeric arms, immutable result, no input mutation', () => {
  const a = inputs(), before = structuredClone(a), result = run(a);
  assert.equal(result.status, 'EXACT');
  assert.equal(result.runtimeAdmission, false);
  assert.equal(result.byCaller[0].exactBodyWords, 1);
  assert.deepEqual(a, before);
  assert.ok(Object.isFrozen(result.byCaller[0]));
});

test('complete differences classify gained, lost, shifted and field-only changes', () => {
  const a = inputs([[-1, 0, -1, 1, 0, 0, 0, 1234], [5, 0, -1, 1, 1, 1, 1, 1234],
    [8, 0, -1, 2, 2, 2, 2, 1234], [9, 0, -1, 1, 2, 3, 3, 1234]]);
  a.report.comparisonWords[0] = word(4);
  a.report.comparisonWords[8] = word(-1);
  a.report.comparisonWords[16] = word(10);
  a.report.comparisonWords[25] = word(-0);
  const result = run(a);
  assert.equal(result.status, 'CHANGED');
  assert.equal(result.changedQueries.length, 4);
  assert.equal(result.byCaller[0].gainedHit, 1);
  assert.equal(result.byCaller[1].lostHit, 1);
  assert.equal(result.byCaller[2].shiftedHit, 1);
  assert.equal(result.maximumDistanceDelta, 6);
  assert.deepEqual(result.changedQueries[3].changedWordIndices, [1]);
});

test('inactive Sun requires matching canonical sentinels', () => {
  assert.equal(run(inputs([[-2, 0, -2, 1, 1, 5, 0, 1234]])).status, 'EXACT');
  for (const row of [[-2, 0, -2, 1, 0, 0, 0, 1234], [-2, 1, -2, 1, 1, 0, 0, 1234]]) {
    assert.throws(() => run(inputs([row])));
  }
  const a = inputs([[-2, 0, -2, 1, 1, 0, 0, 1234]]);
  a.report.comparisonWords[0] = word(-1); a.report.comparisonWords[2] = word(-1);
  assert.throws(() => run(a), /alignment/);
});

test('rejects every provenance mutation and invalid paired schema', () => {
  for (const mutate of [a => a.fixture.code += 'x', a => a.fixture.comparisonCode += 'x',
    a => a.fixture.extra = true, a => a.receipt.codeSHA256 = '0'.repeat(64),
    a => a.receipt.fixtureSHA256 = 'bad', a => a.receipt.count = 20001,
    a => a.receipt.schema = 2, a => a.receipt.queries[0].index = 2 ** 24,
    a => a.fixture.outputBytes = 16, a => a.fixture.completion.value = 0]) {
    const a = inputs(); mutate(a); assert.throws(() => run(a));
  }
});

test('rejects failures, poison, metadata drift and malformed raw words', () => {
  for (const mutate of [a => a.report.status = 'FAIL', a => a.report.errors.push('validation'),
    a => a.report.completionRecords = 0, a => a.report.words.pop(),
    a => a.report.comparisonWords[0] = -1, a => a.report.words[0] = 1.5,
    a => a.report.words[0] = word(NaN), a => a.report.words[1] = word(Infinity),
    a => a.report.words[7] = 0, a => a.report.words[4] = word(1),
    a => a.report.words[5] = word(8), a => a.report.words[6] = word(1),
    a => a.report.words[3] = word(0), a => a.report.comparisonWords[3] = word(2)]) {
    const a = inputs(); mutate(a); assert.throws(() => run(a));
  }
});

test('bounded arrays, duplicate identities and accessors fail without invoking getters', () => {
  const a = inputs(); let touched = false;
  Object.defineProperty(a.fixture, 'surprise', { enumerable: true, get() { touched = true; return 1; } });
  assert.throws(() => run(a)); assert.equal(touched, false);
  const b = inputs([[-1, 0, -1, 1, 0, 7, 0, 1234], [-1, 0, -1, 1, 0, 7, 1, 1234]]);
  assert.throws(() => run(b), /Duplicate/);
  const c = inputs(); delete c.report.words[1]; assert.throws(() => run(c));
  const d = inputs(); d.fixture.code = 'x'.repeat(2 * 1024 * 1024 + 1); assert.throws(() => run(d));
});

test('twelve distinct atmosphere lanes and camera Sun retain complete changed identities', () => {
  const rows = Array.from({ length: 12 }, (_, i) => [-1, 0, -1, 1, 3, 42, i, 1234]);
  rows.push([-1, 0, -1, 1, 4, 42, 12, 1234]);
  const a = inputs(rows);
  for (let i = 0; i < 12; i++) a.receipt.queries[i].sampleIndex = i;
  a.report.comparisonWords[8 * 11] = word(12);
  a.report.comparisonWords[8 * 12] = word(15);
  const result = run(a);
  assert.deepEqual(result.byCaller.map(c => c.name), ['SKY', 'surfaceSun', 'Expand', 'atmosphereSun', 'cameraSun']);
  assert.equal(result.byCaller[3].count, 12);
  assert.equal(result.byCaller[3].gainedHit, 1);
  assert.equal(result.byCaller[4].gainedHit, 1);
  assert.equal(result.changedQueries[0].sampleIndex, 11);
  assert.equal(result.changedQueries[0].sourceRecordIndex, 42);
  assert.equal(Object.hasOwn(result.changedQueries[1], 'sampleIndex'), false);
  assert.equal(result.runtimeAdmission, false);
});

test('rejects duplicate atmosphere lanes, missing/bad lanes and lanes on all other callers', () => {
  const make = () => {
    const a = inputs([[-1, 0, -1, 1, 3, 7, 0, 1234], [-1, 0, -1, 1, 3, 7, 1, 1234]]);
    a.receipt.queries[0].sampleIndex = 0; a.receipt.queries[1].sampleIndex = 1;
    return a;
  };
  const duplicate = make(); duplicate.receipt.queries[1].sampleIndex = 0;
  assert.throws(() => run(duplicate), /Duplicate/);
  for (const lane of [-1, 12, .5, null, '0']) {
    const a = make(); a.receipt.queries[0].sampleIndex = lane;
    assert.throws(() => run(a), /sample index/);
  }
  const missing = make(); delete missing.receipt.queries[0].sampleIndex;
  assert.throws(() => run(missing), /sample index/);
  for (const caller of [0, 1, 2, 4]) {
    const a = inputs([[-1, 0, -1, 1, caller, 7, 0, 1234]]);
    a.receipt.queries[0].sampleIndex = 0;
    assert.throws(() => run(a), /Unexpected/);
  }
});

test('inactive atmosphere Sun follows strict paired sentinel contract, camera Sun cannot be inactive', () => {
  const a = inputs([[-2, 0, -2, 1, 3, 7, 0, 1234]]);
  a.receipt.queries[0].sampleIndex = 5;
  assert.equal(run(a).status, 'EXACT');
  for (const offset of [0, 1, 2]) {
    const bad = structuredClone(a); bad.report.comparisonWords[offset] = word(offset === 1 ? 1 : -1);
    assert.throws(() => run(bad));
  }
  assert.throws(() => run(inputs([[-2, 0, -2, 1, 4, 7, 0, 1234]])), /inactive/);
});

test('supports full 20000-query budget and rejects excess', () => {
  const rows = Array.from({ length: 20000 }, (_, i) => [-1, 0, -1, 1, 4, i, i, 1234]);
  const a = inputs(rows);
  assert.equal(run(a).byCaller[4].exactBodyWords, 20000);
  const excess = inputs(); excess.receipt.count = 20001;
  assert.throws(() => run(excess), /receipt/);
});

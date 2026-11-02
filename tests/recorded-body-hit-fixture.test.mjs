import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeRecordedBodyWords, analyzeRecordedBodyReport, compareRecordedBodyArms } from '../tools/recorded-body-hit-fixture.mjs';

const reference = () => ({ count: 1, expected: [0x40000000], indices: [63], omitTerrain: false, scope: 'body only' });
const words = () => [0x40000000, 0, 0x3f800000, 0, 0x40000000, 0x3f800000, 0, 0x626f6479];
test('recorded body exact positive validates completion, identity and root', () => {
  const result = analyzeRecordedBodyWords(words(), reference());
  assert.equal(result.status, 'PASS'); assert.equal(result.invalid, 0);
  assert.equal(result.recordedRootsMatch, true); assert.equal(result.scope, 'body only');
});
test('one ULP drift fails without quietly adding a tolerance', () => {
  const output = words(); output[0]++;
  const result = analyzeRecordedBodyWords(output, reference());
  assert.equal(result.status, 'FAIL'); assert.equal(result.rootDifferences, 1);
  assert.equal(result.maxRootError, 2 ** -22);
});
test('omission cannot pass even if it does not change a root', () => {
  const result = analyzeRecordedBodyWords(words(), { ...reference(), omitTerrain: true });
  assert.equal(result.status, 'FAIL'); assert.equal(result.omissionDetected, null);
});
test('valid omission root difference is separately detected, never accepted', () => {
  const output = words(); output[0] = 0x40400000;
  const result = analyzeRecordedBodyWords(output, { ...reference(), omitTerrain: true });
  assert.equal(result.status, 'FAIL'); assert.equal(result.omissionDetected, null);
});
test('completion, expected-word identity, row and finite normals are enforced', () => {
  for (const [index, value] of [[7, 0], [4, 0], [6, 1], [1, 0x7fc00000], [5, 0x40000000]]) {
    const output = words(); output[index] = value;
    const result = analyzeRecordedBodyWords(output, reference());
    assert.equal(result.status, 'FAIL'); assert.equal(result.invalid, 1);
  }
});
test('malformed words and extent reject before interpreting GPU data', () => {
  for (const value of [-1, 0x100000000, NaN, '0', 0.5]) {
    const output = words(); output[1] = value;
    assert.throws(() => analyzeRecordedBodyWords(output, reference()), /word identity/);
  }
  assert.throws(() => analyzeRecordedBodyWords([], reference()), /extent/);
});
test('native report envelope cannot hide validation errors or incomplete output', () => {
  const report = { schema: 1, status: 'PASS', errors: [], completionRecords: 1, words: words() };
  assert.equal(analyzeRecordedBodyReport(report, reference()).status, 'PASS');
  for (const patch of [{ schema: 2 }, { status: 'FAIL' }, { errors: ['validation'] }, { errors: null }, { completionRecords: 0 }])
    assert.throws(() => analyzeRecordedBodyReport({ ...report, ...patch }, reference()), /completion\/errors/);
});
test('omission sensitivity compares both arms, not their shared recorded-root drift', () => {
  const report = output => ({ schema: 1, status: 'PASS', errors: [], completionRecords: 1, words: output });
  const a = words(); a[0]++;
  assert.equal(compareRecordedBodyArms(report(a), report(a), reference()).omissionDetected, false);
  const b = a.slice(); b[0]++;
  assert.equal(compareRecordedBodyArms(report(a), report(b), reference()).changedRoots, 1);
});
test('invalid recorded roots cannot serve as an oracle', () => {
  for (const word of [0, 0xbf800000, 0x7f800000, 0x7fc00000])
    assert.throws(() => analyzeRecordedBodyWords(words(), { ...reference(), expected: [word] }), /Positive finite/);
});

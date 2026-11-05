import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { analyzeFirstStepWords, analyzeFirstStepReport } from '../tools/stage-primary-first-step.mjs';
test('first-step groups require complete identities and ordered finite statistics', () => {
  const fixture = { groups: 1, count: 2, marker: 0x66737431 };
  const words = new Uint32Array(12), f = new Float32Array(words.buffer);
  words.set([2, 2, 1, 0, 0]); f.set([3, 4, 4.5, 6], 5); words.set([0, 0, fixture.marker], 9);
  assert.equal(analyzeFirstStepWords(words, fixture, 0).beyondAttempted, 1);
  for (const at of [0, 9, 10, 11]) { const bad = words.slice(); bad[at]++; assert.throws(() => analyzeFirstStepWords(bad, fixture, 0)); }
  const bad = words.slice(); bad[1] = 0; bad[2] = 0; bad[4] = 1;
  assert.throws(() => analyzeFirstStepWords(bad, fixture, 0), /invalid/);
  const poison = words.slice(); poison.fill(0x7fc00000); assert.throws(() => analyzeFirstStepWords(poison, fixture, 0));
  const impossible = words.slice(); impossible[3] = 2;
  assert.throws(() => analyzeFirstStepWords(impossible, fixture, 0), /counters/);
});

test('report analysis requires independent fixture, readback hashes, omission and recovery', () => {
  const sha = b => createHash('sha256').update(b).digest('hex');
  const uniform = Buffer.alloc(496), files = { 'uniforms.bin': uniform };
  const fixture = { schema: 1, kind: 'primary-first-step', count: 2, groups: 1, stride: 12,
    marker: 0x66737431, entryPoint: 'firstStepMain', rootSha256: '1'.repeat(64), firstStepSha256: '2'.repeat(64),
    files: { 'uniforms.bin': sha(uniform), 'source.wgsl': sha('source'), 'relief.bin': sha('relief') } };
  const runs = [0, 1, 2, 3, 4, 0, 0].map((phase, i) => {
    const words = new Uint32Array(12), floats = new Float32Array(words.buffer);
    words.set([2, 0, 0, 0, 0]); floats.set([12, 20, 18, 30], 5); words.set([0, phase, fixture.marker], 9);
    if (i === 5) words.fill(0x7fc00000);
    const u = Buffer.from(uniform); u.writeFloatLE(phase, 107 * 4);
    return { phase, omit: i === 5, words: [...words], outputSha256: sha(Buffer.from(words.buffer)), uniformSha256: sha(u) };
  });
  const report = { state: 'complete', ok: true, retired: true, errors: [], validationErrors: [],
    uncapturedErrors: [], deviceLosses: [], hashes: { ...fixture.files }, fixture, runs };
  const built = { fixture: structuredClone(fixture), files };
  assert.equal(analyzeFirstStepReport(report, built).decision, 'PREFIX_ADDS_NO_FIRST_STEP_REACH');
  for (const mutate of [r => r.errors.push('timeout'), r => r.retired = false,
    r => r.runs.pop(), r => r.runs[1].phase = 0, r => r.runs[0].words[0]++,
    r => r.runs[0].words[0] = -1, r => r.hashes['source.wgsl'] = '0'.repeat(64),
    r => r.runs[5] = structuredClone(r.runs[0]), r => r.runs[6].outputSha256 = '0'.repeat(64)]) {
    const bad = structuredClone(report); mutate(bad);
    assert.throws(() => analyzeFirstStepReport(bad, built));
  }
});

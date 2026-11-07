import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { decodeHalf } from '../tools/dof-prefilter-gpu.mjs';
import { measureDofImpulse } from '../tools/dof-energy-metrics.mjs';
import { assessDofImpulseResults } from '../tools/dof-impulse-acceptance.mjs';
import { buildDofImpulseCases } from '../tools/dof-impulse-gpu.mjs';

test('retained rejected impulse metrics are reconstructed from every real GPU frame, not display pixels', () => {
  const base = new URL('../docs/evidence/dof-impulse-20261107/', import.meta.url);
  const report = JSON.parse(readFileSync(new URL('report.json', base), 'utf8'));
  const assessment = JSON.parse(readFileSync(new URL('assessment.json', base), 'utf8'));
  // Frozen failed baseline, not an assertion that future working code retains
  // this rejected operator. New candidates need their own successful evidence.
  const source = readFileSync(new URL('gather.wgsl', base), 'utf8');
  assert.equal(report.sourceSha256, 'eb7aa8ba9bedb080d08dd854e4bb6b29d9346cde15a4a5bf5a5c2b62802bae0b');
  assert.equal(createHash('sha256').update(source).digest('hex'), report.sourceSha256);
  assert.equal(report.executionPassed, true); assert.deepEqual(report.errors, []); assert.equal(report.results.length, 21);
  const fixture = buildDofImpulseCases();
  for (const result of report.results) {
    assert.equal(result.frames, result.mode === 2 ? 16 : 1);
    assert.equal(result.inputMass, fixture.inputMass);
    const mean = new Float64Array(64 * 64 * 4);
    for (let seed = 0; seed < result.frames; seed++) {
      const raw = gunzipSync(readFileSync(new URL(`${result.name}-${result.mode}-${seed}.bin.gz`, base)));
      assert.equal(raw.length, 64 * 64 * 8);
      for (let i = 0; i < mean.length; i++) {
        const value = decodeHalf(raw.readUInt16LE(i * 2));
        assert.ok(Number.isFinite(value) && value >= 0); mean[i] += value / result.frames;
      }
    }
    assert.deepEqual(measureDofImpulse({ width: 64, height: 64, rgba: mean, center: fixture.center }), result.metrics);
    if (result.neighborMetrics) assert.deepEqual(measureDofImpulse({ width: 64, height: 64, rgba: mean, center: fixture.neighbor, channel: 2 }), result.neighborMetrics);
  }
  assert.deepEqual(assessDofImpulseResults({ results: report.results, center: fixture.center }), assessment);
  // A valid execution is explicitly NOT quality admission. Do not weaken these
  // budgets to make this rejected baseline a passing replacement renderer.
  assert.equal(assessment.complete, true); assert.equal(assessment.passed, false);
  for (const mode of [1, 2, 3]) {
    const mixed = report.results.find(r => r.name === 'near-mixed' && r.mode === mode);
    assert.ok(mixed.metrics.mass / mixed.inputMass < .85);
    const solo = report.results.find(r => r.name === 'near-2' && r.mode === mode);
    assert.ok(mixed.metrics.rmsRadius > solo.metrics.rmsRadius * 9);
  }
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { analyzeCapturedPointRootReport } from '../tools/captured-point-root-fixture.mjs';

test('captured root analyzer rejects refinement outside the submitted bisection bracket', () => {
  const fixture = { cases: [{ name: 'review', count: 1, witnesses: [{ seed: 10,
    direction: { x: 0, y: 0, z: -1 }, bracket: [9, 11],
    status: 'continuous-model-candidate', refinedDistance: 10 }] }],
    source: { capture: 'review-only-synthetic' }, shaderSha256: 'review-shader' };
  const report = { schema: 1, status: 'GPU_COMPLETE', phase: 'complete', errors: [], pipelineCreationMs: 1,
    source: fixture.source, shaderSha256: fixture.shaderSha256,
    fixtureSha256: createHash('sha256').update(JSON.stringify(fixture, null, 2)).digest('hex'),
    cases: [{ name: 'review', count: 1, omittedWords: 12,
      values: [10, 0, 0, 0, 1, -1, 10, 0, 1234567, 0, 10, 1] }] };
  assert.equal(analyzeCapturedPointRootReport(report, fixture).signFailures, 0);
  for (const refined of [8, 12]) {
    const changed = structuredClone(report); changed.cases[0].values[6] = refined;
    assert.throws(() => analyzeCapturedPointRootReport(changed, fixture),
      /bracket|refin|identity|completion/, `impossible bisection output ${refined} must reject`);
  }
});

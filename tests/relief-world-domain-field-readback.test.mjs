import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { probeReliefWorldDomainFields } from '../tools/probe-relief-world-domain-field.mjs';

test('GPU projection + CPU radial/source fields preserve real nonvacuous event coverage', () => {
  const bytes = gunzipSync(readFileSync(new URL('../docs/evidence/relief-world-domain-field-20261107/report.json.gz', import.meta.url)),
    { maxOutputLength: 4 * 1024 * 1024 });
  assert.equal(createHash('sha256').update(bytes).digest('hex'), 'b1a61aadfd8b895d5379887b3eb7601e5a7742dc269f3b605c4a13df569f88c3');
  const retained = JSON.parse(bytes), actual = probeReliefWorldDomainFields();
  assert.deepEqual(actual, retained);
  assert.equal(actual.ok, true); assert.deepEqual(actual.gates, { safetyPassed: true, nonVacuous: true, ok: true, performanceAccepted: false });
  assert.deepEqual(actual.model.normal, { terrainRows: 1140, supported: 1054, positiveIntervals: 21, positivePoints: 0, positiveRootIntervals: 0 });
  assert.deepEqual(actual.model.changed, { terrainRows: 1140, supported: 1054, positiveIntervals: 1049, positivePoints: 4, positiveRootIntervals: 0 });
  assert.deepEqual(actual.comparison, { positiveIntervalDelta: 0, positiveEventDelta: 0 });
  assert.equal(actual.overlap.all.events, 4204); assert.equal(actual.overlap.all.positiveEvents, 1066);
  assert.equal(actual.overlap.all.outsideEvents, 0); assert.equal(actual.overlap.all.unsafePositiveEvents, 0); assert.equal(actual.stepFieldEscapes, 0);
  for (const group of Object.values(actual.observations)) assert.deepEqual(group, {
    samples: 5334, supported: 5029, unresolved: 305, radialEscapes: 0, heightEscapes: 0, fieldEscapes: 0, unitWeightViolations: 0,
  });
  for (const row of actual.model.rows) {
    assert.equal(row.positiveInModel, row.field !== null && row.field[0] > row.threshold);
    if (row.kind === 'leaf' || row.kind === 'hit-root-control') assert.equal(row.threshold, Math.max(.05, Math.abs(row.interval[1]) * 1e-6));
    else { assert.equal(row.field, null); assert.equal(row.threshold, null); }
    if (row.group === 'normal' && row.kind === 'leaf' && row.expectedRoot > 0 && row.expectedRoot >= row.interval[0] && row.expectedRoot <= row.interval[1]) {
      assert.equal(row.positiveInModel, false);
    }
  }
  for (const key of ['canRejectRay', 'fieldCertificate', 'portableWgslCertificate', 'performanceAccepted']) assert.equal(actual[key], false);
});

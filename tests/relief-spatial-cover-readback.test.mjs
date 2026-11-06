import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { probeCapturedSpatialCover } from '../tools/probe-relief-spatial-cover.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
test('retained shared-domain experiment reproduces and cannot claim an acceleration', () => {
  const bytes = gunzipSync(readFileSync(new URL('../docs/evidence/relief-spatial-cover-20261107/report.json.gz', import.meta.url)),
    { maxOutputLength: 2 * 1024 * 1024 });
  assert.equal(sha(bytes), '09975da538076b48fbadcf2bbd7c87bbdb340bc17924acb53defa60357c1ab29');
  const retained = JSON.parse(bytes), actual = probeCapturedSpatialCover();
  assert.equal(retained.schemaVersion, 1);
  assert.deepEqual(actual.sourcePins, retained.sourcePins);
  assert.deepEqual(actual.pins, retained.pins);
  assert.deepEqual(actual.frame, retained.frame);
  assert.equal(actual.logicalSha256, retained.logicalSha256);
  assert.deepEqual(actual.partition, retained.partition);
  assert.deepEqual(actual.reasons, retained.reasons);
  assert.deepEqual(actual.observation, retained.observation);
  assert.deepEqual(actual.observation && { ...actual.observation, rays: undefined }, {
    total: 4204, inside: 3430, supported: 209, positive: 0, escapes: 0,
    unsafePositive: 0, visits: 65170, rays: undefined,
  });
  for (const key of ['canRejectRay', 'fieldCertificate', 'portableWgslCertificate', 'performanceAccepted']) {
    assert.equal(retained[key], false); assert.equal(actual[key], false);
  }
});

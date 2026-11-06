import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { probeCapturedCoreSourceCover } from '../tools/probe-relief-core-source-cover.mjs';

test('shared core bounds reproduce all retained interval, event and observed-source results', () => {
  const bytes = gunzipSync(readFileSync(new URL('../docs/evidence/relief-core-source-cover-20261107/report.json.gz', import.meta.url)),
    { maxOutputLength: 8 * 1024 * 1024 });
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '066059e89a398036c8f32a37102c0dc8bf18cde4fe367f9760c4d7ea79e20ec4');
  const retained = JSON.parse(bytes), actual = probeCapturedCoreSourceCover();
  const stripWall = r => { const { prepareWallMs, ...stable } = r; assert.ok(prepareWallMs >= 0); return stable; };
  assert.deepEqual(stripWall(actual), stripWall(retained));
  assert.equal(actual.observation.total, 4204); assert.equal(actual.observation.supported, 3115);
  assert.equal(actual.observation.positive, 2980);
  assert.equal(actual.observation.escapes, 0); assert.equal(actual.observation.unsafePositive, 0);
  assert.deepEqual(actual.segments, { total: 1136, supported: 1050, positive: 21, positiveEvents: 1066,
    escapes: 0, unsafePositive: 0, positiveRootIntervals: 0 });
  for (const group of Object.values(actual.retainedGpuSamples)) {
    assert.equal(group.total, 5334); assert.equal(group.inside, 5137);
    assert.equal(group.heightEscapes, 0); assert.equal(group.fieldEscapes, 0); assert.equal(group.unitWeightViolations, 0);
  }
  for (const ray of actual.observation.rays) {
    for (const segment of ray.segments) {
      assert.equal(segment.positiveInModel, segment.field !== null && segment.field[0] > Math.max(.05, segment.interval[1] * 1e-6));
      if (ray.expectedRoot > 0 && ray.expectedRoot >= segment.interval[0] && ray.expectedRoot <= segment.interval[1]) {
        assert.equal(segment.positiveInModel, false);
      }
    }
  }
  for (const key of ['canRejectRay', 'fieldCertificate', 'portableWgslCertificate', 'performanceAccepted']) assert.equal(actual[key], false);
  assert.deepEqual(actual.directGrid, { width: 32, height: 16, stride: 8, bytes: 16384,
    sha256: '7400b0298f0de6936499bbd49066a84a246ed21d2a8fcfa814752fc632260cc5' });
  const controlBytes = gunzipSync(readFileSync(new URL('../docs/evidence/relief-core-source-cover-20261107/root-control.json.gz', import.meta.url)),
    { maxOutputLength: 8 * 1024 * 1024 });
  assert.equal(createHash('sha256').update(controlBytes).digest('hex'), 'dcf78d762b8b2ab5152ac414feebbb6a4681f71f11ca94208d6b00c29aa8c14b');
  const control = probeCapturedCoreSourceCover({ rootControl: true });
  assert.deepEqual(stripWall(control), stripWall(JSON.parse(controlBytes)));
  assert.equal(control.segments.positive, 3); assert.equal(control.segments.positiveEvents, 398);
  assert.equal(control.observation.positive, 1340);
  assert.equal(control.observation.escapes, 0); assert.equal(control.segments.escapes, 0);
  for (let i = 0; i < control.observation.rays.length; i++) {
    const root = control.observation.rays[i], detailed = actual.observation.rays[i];
    for (const key of ['segments', 'events']) for (let j = 0; j < root[key].length; j++) {
      if (root[key][j].positiveInModel) assert.equal(detailed[key][j].positiveInModel, true);
    }
  }
});

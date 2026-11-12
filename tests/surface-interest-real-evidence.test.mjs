import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {createSurfaceInterestSampler} from '../engine/terrain/surface-interest-sampler.mjs';
const root = new URL('../docs/evidence/surface-interest-real-cpu-20261112/', import.meta.url);
const read = name => readFileSync(new URL(name, root));
const report = JSON.parse(read('report.json'));

test('actual v4 CPU control retains source provenance and all refresh outputs', () => {
  assert.equal(report.passed, true); assert.equal(report.packet.version, 4);
  assert.equal(report.packet.bytes, 12886552);
  for (const [name, hash] of Object.entries(report.sourceHashes)) {
    assert.equal(createHash('sha256').update(read('source-' + name.replaceAll('/', '__'))).digest('hex'), hash);
  }
  const path = JSON.parse(read('path.json')), baseline = report.cohorts[0].requests;
  assert.deepEqual(report.order, ['A', 'B', 'B', 'A', 'A', 'B']);
  assert.equal(path.length, 60);
  let baseCalls = 0, sampledCalls = 0, baseSamples = 0, sampledSamples = 0;
  for (const [index, cohort] of report.cohorts.entries()) {
    assert.equal(cohort.index, index); assert.ok(cohort.cpuWallMs > 0);
    assert.equal(cohort.requests.length, 60);
    const sampled = cohort.role === 'sampled';
    let frame = 0, calls = 0;
    const sampler = createSurfaceInterestSampler({sample: () => {calls++; return baseline[frame].result;}});
    for (const request of cohort.requests) {
      frame = request.index;
      assert.ok(request.ageMs >= 0 && request.ageMs < 100);
      assert.deepEqual(request.result, baseline[request.sourceFrame].result);
      if (request.refresh) assert.equal(request.sourceFrame, frame);
      if (sampled) {
        const value = sampler.sample({position: path[frame].position, forward: report.settings.forward,
          body: report.settings.body, timeMs: path[frame].timeMs});
        assert.deepEqual(value, request.result);
      }
    }
    assert.equal(cohort.callbackCount, sampled ? calls : 60);
    assert.equal(cohort.queryStats.calls, cohort.callbackCount);
    assert.equal(cohort.queryStats.memoHits, 0);
    assert.equal(cohort.queryStats.unresolved, 0);
    if (sampled) {sampledCalls += calls; sampledSamples += cohort.fieldSamples;}
    else {baseCalls += cohort.callbackCount; baseSamples += cohort.fieldSamples;}
  }
  assert.deepEqual({baseCalls, sampledCalls, baseSamples, sampledSamples},
    {baseCalls: 180, sampledCalls: 30, baseSamples: 23400, sampledSamples: 3900});
});

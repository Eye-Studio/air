import test from 'node:test';
import assert from 'node:assert/strict';
import {profileRocketIdle, summarizeMs, validateBudget} from '../tools/rocket-idle-cpu-profile.mjs';

test('timing summaries and frame budgets have deterministic contracts', () => {
  assert.deepEqual(summarizeMs([4, 1, 3, 2]), {calls: 4, medianMs: 2, p95Ms: 4, totalMs: 10});
  assert.deepEqual(summarizeMs([]), {calls: 0, medianMs: null, p95Ms: null, totalMs: 0});
  for (const value of [[NaN], [-1], [Infinity]]) assert.throws(() => summarizeMs(value));
  for (const options of [{warmupFrames: 0}, {sampleFrames: 121}, {sampleFrames: 1.5}]) {
    assert.throws(() => validateBudget(options), /240/);
  }
});

test('actual WASM/Jolt idle attribution stays bounded, paused or supported with unchanged fuel',
  {timeout: 60000}, async t => {
    const report = await profileRocketIdle();
    // One bounded job emits the full reproducibility receipt without writing extra files.
    t.diagnostic(JSON.stringify(report));
    assert.equal(report.input.triangles, 9040);
    assert.ok(report.input.cloudPoints > 1000);
    assert.ok(report.input.totalFrames <= 240);
    for (const hash of [...Object.values(report.hashes), report.input.missionHash, report.input.cloudHash]) {
      assert.match(hash, /^[0-9a-f]{64}$/);
    }
    const [paused, running] = report.cases;
    assert.deepEqual(paused.measuredCounts, {});
    assert.deepEqual(paused.warmupCounts, {});
    assert.equal(paused.finalTimeSeconds, 0);
    assert.equal(paused.finalRunning, false);
    assert.equal(running.finalRunning, true);
    assert.equal(running.finalPausedReason, null);
    assert.equal(running.measuredCounts.successfulFlightSteps, report.input.sampleFrames * 2);
    assert.equal(running.measuredCounts.successfulJoltSteps, report.input.sampleFrames * 2);
    assert.equal(running.measuredCounts.contactAttempts, report.input.sampleFrames * 2);
    // Authored spawn starts 2.5 m above source-hull support; include its actual settling transition.
    assert.ok(running.measuredCounts.touchingCorrections > 0);
    assert.ok(running.measuredCounts.touchingCorrections <= running.measuredCounts.contactAttempts);
    assert.equal(running.warmupCounts.successfulFlightSteps, report.input.warmupFrames * 2);
    assert.equal(running.warmupCounts.successfulJoltSteps, report.input.warmupFrames * 2);
    assert.ok(Math.abs(running.finalTimeSeconds - (report.input.warmupFrames + report.input.sampleFrames) / 60) < 1e-12);
    // Millimeter-scale support tolerance, not an assertion on machine-dependent timings.
    assert.ok(Math.abs(running.finalPadHeightM - 22.5) < .01, JSON.stringify(running));
    // Existing contact/integrator publication retains ~0.041 m/s downward speed at rest.
    // This is a bounded residual-motion gate, not a claim of zero-velocity equilibrium.
    assert.ok(running.finalSpeedMps < .1, `Residual speed: ${running.finalSpeedMps} m/s`);
    for (const entry of report.cases) {
      assert.equal(entry.initialFuelKg, entry.finalFuelKg);
      assert.equal(entry.finalFuelKg, 200000);
      assert.ok(entry.finalSnapshot.every(Number.isFinite));
      for (const name of ['sessionTick', 'sessionSnapshot', 'runtimeSnapshot']) {
        assert.equal(entry.timings[name].calls, report.input.sampleFrames);
      }
      for (const metric of Object.values(entry.timings)) {
        assert.ok(metric.medianMs >= 0 && metric.p95Ms >= metric.medianMs);
      }
    }
  });

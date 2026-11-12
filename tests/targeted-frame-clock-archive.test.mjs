import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {readFrameClockDiagnostic} from '../tools/frame-clock-diagnostic-evidence.mjs';
import {readPointPairRhiEvidence} from '../tools/point-pair-rhi-evidence.mjs';
const evidence = loadRocketEvidence(new URL('../docs/evidence/targeted-frame-clocks-20261112/', import.meta.url), []);
const read = name => evidence.blob(evidence.archive.cases.clock.files[name]);

test('actual clock archive preserves limited coverage without claiming performance acceptance', async () => {
  assert.equal(evidence.manifest.sha256, 'd1df7f87a448a54b833c6b03d9185d3ae20b90740d66c23bebab0ff5127b1e55');
  const report = await readFrameClockDiagnostic('', {read});
  assert.deepEqual(report, evidence.manifest.result);
  assert.equal(report.performanceAcceptance, false);
  let frames = 0, covered = 0;
  for (const state of report.states) for (const cohort of state.cohorts) {
    frames += cohort.clockSummary.coverage.frames;
    covered += cohort.clockSummary.coverage.sampledFrames;
    assert.equal(cohort.observation.clockObservation.closeObserved, true);
    assert.deepEqual(cohort.clockSummary.errors, []);
  }
  assert.equal(frames, 960); assert.equal(covered, 270);
  await assert.rejects(readPointPairRhiEvidence('', {read}), /Clock-correlation diagnostics/);
});

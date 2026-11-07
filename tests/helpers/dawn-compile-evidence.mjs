import assert from 'node:assert/strict';
import { verifiedEvidence } from './verified-evidence.mjs';

export function assertCompileArms(root, binarySha256, {sourceVariantBaseSha256 = null} = {}) {
  if (sourceVariantBaseSha256 !== null) assert.match(sourceVariantBaseSha256, /^[a-f0-9]{64}$/);
  const { get, json } = verifiedEvidence(root, 1024 * 1024);
  const report = json('report.json');
  for (const arm of ['before', 'candidate']) {
    const rows = get(arm + '-stdout.log').toString().trim().split(/\r?\n/).map(JSON.parse);
    assert.equal(rows.length, 2); assert.equal(rows[0].event, 'provenance');
    assert.equal(rows[0].backend, 'd3d12');
    if (sourceVariantBaseSha256 === null) assert.equal(rows[0].stage, 'specularSolarLighting');
    else {
      assert.equal(rows[0].baseCodeSHA256, sourceVariantBaseSha256);
      assert.equal(rows[0].mode, arm === 'before' ? 'original' : 'candidate');
    }
    assert.equal(rows[0].selectedCodeSHA256, report.arms[arm].selectedCodeSHA256);
    assert.equal(rows[0].metadataSHA256, report.arms[arm].metadataSHA256);
    assert.equal(rows[1].ok, true); assert.deepEqual(rows[1].errors, []);
    assert.ok(Number.isFinite(rows[1].timings.pipelineMs) && rows[1].timings.pipelineMs > 0);
    assert.equal(rows[1].timings.pipelineMs, report.arms[arm].pipelineMs);
    assert.equal(rows[1].adapterInfo.isFallbackAdapter, false);
    assert.equal(rows[1].compileOnly, true); assert.equal(rows[1].image, false); assert.equal(rows[1].fps, null);
    const guard = json(arm + '-guard.json');
    assert.equal(guard.exitCode, 0); assert.equal(guard.failure, null); assert.deepEqual(guard.cleanupErrors, []);
    assert.equal(guard.jobBytes, 6 * 1024 ** 3); assert.equal(guard.wallSeconds, 120);
    assert.equal(guard.clockPolicy, 'unaltered'); assert.equal(guard.performanceAccepted, false);
    assert.equal(guard.binarySha256, binarySha256);
  }
  return report;
}

export function assertRejectedFirstControl(report, beforeMs, candidateMs) {
  assert.equal(report.arms.before.pipelineMs, beforeMs); assert.equal(report.arms.candidate.pipelineMs, candidateMs);
  assert.equal(report.ratio, candidateMs / beforeMs);
  assert.equal(report.requiredRatio, 0.8); assert.ok(report.ratio > report.requiredRatio);
  assert.equal(report.compileAccepted, false); assert.equal(report.afterControlRun, false);
  assert.equal(report.nativeMatrixRun, false); assert.equal(report.ordinaryAccepted, false);
}

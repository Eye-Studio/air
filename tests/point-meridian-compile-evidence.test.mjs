// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { pointMeridianCandidateSource } from '../tools/point-meridian-candidate.mjs';

test('entry-v0 historical: actual current-source experimental predicate fails its fixed compiler gate without runtime admission', async () => {
  const { get, json } = verifiedEvidence(new URL('../docs/evidence/point-meridian-candidate-20261107/', import.meta.url));
  const report = json('report.json');
  const host = await loadRayTransport('specular');
  const original = host.manifest.buildSpecularTransportWGSL(host.ray, CURRENT_SPECULAR_PARAMS).files['specular-solar-lighting.wgsl'];
  const candidate = pointMeridianCandidateSource(original, host.window.EngineWgslModuleSelector);
  const sha = s => createHash('sha256').update(s).digest('hex');
  const results = [];
  for (const [i, arm] of ['before','candidate'].entries()) {
    const rows = get(arm+'-stdout.log').toString().trim().split(/\r?\n/).map(JSON.parse), guard = json(arm+'-guard.json');
    assert.equal(rows.length,2); assert.equal(rows[0].event,'provenance');
    assert.equal(rows[0].mode, i ? 'candidate' : 'original'); assert.equal(rows[0].backend,'d3d12');
    assert.equal(rows[0].selectedCodeSHA256,sha(i ? candidate : original));
    assert.equal(rows[0].selectedCodeSHA256,report.arms[arm].selectedCodeSHA256);
    assert.equal(rows[0].baseCodeSHA256,sha(original));
    assert.equal(rows[0].metadataSHA256,report.arms[arm].metadataSHA256);
    for (const k of ['portableWgslCertificate','qualityAccepted','performanceAccepted','ordinaryAccepted']) assert.equal(rows[0].candidateAdmission[k],false);
    assert.equal(rows[1].ok,true); assert.deepEqual(rows[1].errors,[]); assert.deepEqual(rows[1].diagnostics,[]);
    assert.equal(rows[1].adapterInfo.isFallbackAdapter,false); assert.equal(rows[1].compileOnly,true);
    assert.equal(rows[1].image,false); assert.equal(rows[1].fps,null);
    assert.equal(rows[1].timings.pipelineMs,report.arms[arm].pipelineMs);
    assert.equal(guard.childId,[19780,18936][i]); assert.equal(guard.exitCode,0);
    assert.equal(guard.failure,null); assert.deepEqual(guard.cleanupErrors,[]);
    assert.equal(guard.jobBytes,6*1024**3); assert.equal(guard.wallSeconds,120); assert.equal(guard.outputBytes,256*1024**2);
    assert.equal(guard.clockPolicy,'unaltered'); assert.equal(guard.performanceAccepted,false);
    assert.equal(guard.captureSha256,'bedb82a5c29a9902aed0dd931e0006b9ff75cfb18a15ad23937730e2ca50d68b');
    assert.equal(guard.binarySha256,'58e74bf02fc5bbacc41dcb8bef089961cd5bddd37830b87784e4fc624d145d1f');
    assert.equal(get(arm+'-stderr.log').length,0); results.push(rows[1]);
  }
  assert.deepEqual(results[0].adapterInfo,results[1].adapterInfo);
  assert.deepEqual(results[0].requiredLimits,results[1].requiredLimits);
  assert.equal(report.arms.before.metadataSHA256,report.arms.candidate.metadataSHA256);
  assert.equal(report.arms.before.pipelineMs,24240.3797); assert.equal(report.arms.candidate.pipelineMs,41526.5131);
  assert.equal(report.ratio,41526.5131/24240.3797); assert.equal(report.requiredRatio,1.1);
  assert.ok(report.ratio>report.requiredRatio);
  for (const k of ['compileAccepted','afterControlRun','nativeMatrixRun','ordinaryAccepted','performanceAccepted','portableWgslCertificate']) assert.equal(report[k],false);
});

// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assertCompileArms } from './helpers/dawn-compile-evidence.mjs';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { transformGlobalFieldReuseExit } from '../tools/global-field-reuse-exit.mjs';

const root = new URL('../docs/evidence/global-field-reuse-exit-20261107/', import.meta.url);
const skyRoot = new URL('../docs/evidence/sky-sun-call-fusion-20261107/', import.meta.url);
const base = '7955dc48bc46f6749a9206776d4fd4f62a5cb36f00cbd118fd9d7d4ec3c7e7cd';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

test('entry-v0 historical: cached-field compiler failure uses exact original Sky control bytes, not a relabeled run', async () => {
  const report = assertCompileArms(root, '58e74bf02fc5bbacc41dcb8bef089961cd5bddd37830b87784e4fc624d145d1f',
    {sourceVariantBaseSha256: base});
  const evidence = verifiedEvidence(root), sky = verifiedEvidence(skyRoot);
  for (const name of ['stdout.log', 'stderr.log', 'guard.json']) {
    assert.ok(evidence.get('before-' + name).equals(sky.get('before-' + name)));
    assert.ok(readFileSync(new URL('before-' + name + '.gz', root))
      .equals(readFileSync(new URL('before-' + name + '.gz', skyRoot))));
  }
  assert.deepEqual(report.controlReuse, {evidence:'docs/evidence/sky-sun-call-fusion-20261107',
    arm:'before',childId:29288,guardMode:'sky-sun-fusion-before-compile',rawBytesUnchanged:true});
  const host = await loadRayTransport('specular');
  const original = host.manifest.buildSpecularTransportWGSL(host.ray, CURRENT_SPECULAR_PARAMS).files['specular-solar-lighting.wgsl'];
  const candidate = transformGlobalFieldReuseExit(original, host.window.EngineWgslModuleSelector);
  assert.equal(sha(original), base);
  assert.equal(sha(candidate), '900b4eadbe5bd67672b9322c1535cab726706d4f8f0f7da4c70fae652293dfa1');
  const rows = [];
  for (const [i, arm] of ['before','candidate'].entries()) {
    const log = evidence.get(arm+'-stdout.log').toString().trim().split(/\r?\n/).map(JSON.parse);
    const guard = evidence.json(arm+'-guard.json');
    assert.equal(guard.childId,[29288,4448][i]);
    assert.equal(guard.mode,['sky-sun-fusion-before-compile','global-field-reuse-candidate-compile'][i]);
    assert.equal(guard.captureSha256,'bedb82a5c29a9902aed0dd931e0006b9ff75cfb18a15ad23937730e2ca50d68b');
    assert.equal(guard.outputBytes,256*1024**2);
    assert.equal(guard.compileOnly,true); assert.equal(guard.image,false); assert.equal(guard.fps,null);
    assert.deepEqual(log[1].diagnostics,[]);
    assert.equal(log[0].selectedCodeSHA256,sha(i ? candidate : original));
    assert.equal(log[0].metadataSHA256,'0ff27850c043099773e3152d0e6c7433f95361bf97bd731b031f55d3e6a7135e');
    for (const k of ['portableWgslCertificate','qualityAccepted','performanceAccepted','ordinaryAccepted']) assert.equal(log[0].candidateAdmission[k],false);
    rows.push(log);
  }
  // A reused original log intentionally still names the Sky experiment policy.
  assert.match(rows[0][0].candidateAdmission.method,/camera\/volume/);
  assert.match(rows[1][0].candidateAdmission.method,/post-coordinate spatial/);
  assert.equal(rows[1][0].candidateAdmission.roundedContextEquivalenceProven,false);
  assert.equal(rows[1][0].candidateAdmission.canRejectRay,false);
  assert.deepEqual(rows[0][1].adapterInfo,rows[1][1].adapterInfo);
  assert.deepEqual(rows[0][1].requiredLimits,rows[1][1].requiredLimits);
  assert.equal(report.arms.before.pipelineMs,25217.2625);
  assert.equal(report.arms.candidate.pipelineMs,39201.2452);
  assert.equal(report.ratio,39201.2452/25217.2625);
  assert.equal(report.requiredRatio,1.1); assert.ok(report.ratio>report.requiredRatio);
  for (const k of ['compileAccepted','afterControlRun','nativeMatrixRun','ordinaryAccepted','qualityAccepted','performanceAccepted','portableWgslCertificate']) assert.equal(report[k],false);
});

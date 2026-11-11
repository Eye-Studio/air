import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyLocalShadowRhi} from '../tools/local-shadow-method-rhi-evidence.mjs';
test('same-RHI shared resources preserve all48frames but retain two failed P95 states',async()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/local-shadow-one-rhi-20261111/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'6f720038b90b3bb78e0dbd14d3e6afb20a06f8080b8f20e99cab75a9b923d644');
  const files=e.archive.cases.rhi.files;
  const read=async name=>{assert.ok(files[name],name);return e.blob(files[name]);};
  const r=await verifyLocalShadowRhi(read);
  assert.equal(r.sameRhi,true);assert.equal(r.allMethods,true);assert.equal(r.imagesExact,true);
  assert.equal(r.resourcesReleased,117);assert.equal(r.performanceAccepted,false);
  assert.deepEqual(r.states.filter(s=>s.medianRatio>1.05||s.p95Ratio>1.05).map(s=>[s.mode,s.pose]),[[3,1],[0,0]]);
  assert.equal(r.states[1].p95Ratio,1.09375);assert.equal(r.states[2].p95Ratio,1.135135135135135);
});

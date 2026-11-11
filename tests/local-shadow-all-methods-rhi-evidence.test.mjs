import test from 'node:test';
import assert from 'node:assert/strict';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyLocalShadowRhi} from '../tools/local-shadow-method-rhi-evidence.mjs';
test('all-method GPU transitions preserve48frames but retain two failed P95 cost gates',async()=>{
  const e=loadRocketEvidence(new URL('../docs/evidence/local-shadow-all-methods-rhi-20261111/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'94610a64a424ffffb7d1f881919755df501c88123151bfc2ef9a8d6f6b2d833e');
  const files=e.archive.cases.rhi.files;
  const r=await verifyLocalShadowRhi(async name=>{assert.ok(files[name],name);return e.blob(files[name]);});
  assert.equal(r.allMethods,true);assert.equal(r.imagesExact,true);assert.equal(r.resourcesReleased,183);
  assert.equal(r.performanceAccepted,false);
  assert.deepEqual(r.states.filter(s=>s.medianRatio>1.05||s.p95Ratio>1.05).map(s=>[s.mode,s.pose]),[[0,0],[2,1]]);
  assert.equal(r.states[2].p95Ratio,1.135135135135135);
  assert.equal(r.states[5].p95Ratio,1.0714285714285714);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {loadRocketEvidence} from './helpers/rocket-evidence-cas.mjs';
import {verifyLocalShadowRhi} from '../tools/local-shadow-method-rhi-evidence.mjs';
function capture(){
  const e=loadRocketEvidence(new URL('../docs/evidence/local-shadow-full-rhi-20261111/',import.meta.url),[]);
  assert.equal(e.manifest.sha256,'35f8ef10160e04a20015ab89f2729aa5dbb3805d8d5626853d92e6e04cfa07ed');
  const files=new Map(Object.entries(e.archive.cases.rhi.files).map(([name,ref])=>[name,e.blob(ref)]));
  return{files,read:async name=>{assert.ok(files.has(name),name);return files.get(name);}};
}
test('full-RHI local method3 capture has twelve exact frames, positive actor/shadows and bounded cost',async()=>{
  const c=capture(),r=await verifyLocalShadowRhi(c.read);
  assert.equal(r.imagesExact,true);assert.equal(r.performanceAccepted,true);assert.equal(r.resourcesReleased,147);
  assert.equal(r.actorPixels,107969);assert.equal(r.shadowPixels,135401);
});
test('full-RHI image corruption rejects and a cost regression is never waived by image equality',async()=>{
  const c=capture(),image=Buffer.from(c.files.get('probe/cohort1-state0.rgba'));image[0]^=1;
  c.files.set('probe/cohort1-state0.rgba',image);await assert.rejects(verifyLocalShadowRhi(c.read));
  const d=capture(),report=JSON.parse(d.files.get('probe/report.json'));
  for(const cohort of report.cohorts)if(cohort.owner==='candidate')for(const s of cohort.states)
    for(const frame of s.gpu)frame.gpuFrameMs*=2;
  const bytes=Buffer.from(JSON.stringify(report));d.files.set('probe/report.json',bytes);
  // Re-pin the deliberately authored synthetic report to exercise the cost gate itself.
  const manifest=JSON.parse(d.files.get('probe/manifest.json'));
  manifest.pins['report.json']={bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
  d.files.set('probe/manifest.json',Buffer.from(JSON.stringify(manifest)));
  const r=await verifyLocalShadowRhi(d.read);assert.equal(r.imagesExact,true);assert.equal(r.performanceAccepted,false);
});

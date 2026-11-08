// Historical entry-v0 receipts: hashes and raw outputs remain immutable.
// Current exit-v1 kernel is checked separately; this is not current GPU/image proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifiedEvidence } from './helpers/verified-evidence.mjs';
import { loadEntryNormalV0Transport as loadRayTransport } from './helpers/ray-transport.mjs';
import { CURRENT_SPECULAR_PARAMS } from '../tools/current-specular-capture.mjs';
import { buildFixedReliefStage } from '../tools/relief-fixed-storage.mjs';

test('entry-v0 historical: fixed storage fails compiler gate against independent layout and reused original controls',async()=>{
  const evidence=verifiedEvidence(new URL('../docs/evidence/relief-fixed-storage-20261107/',import.meta.url));
  const sky=verifiedEvidence(new URL('../docs/evidence/sky-sun-call-fusion-20261107/',import.meta.url));
  for(const name of ['stdout.log','stderr.log','guard.json']) assert.ok(evidence.get('before-'+name).equals(sky.get('before-'+name)));
  const report=evidence.json('report.json');
  const host=await loadRayTransport('specular');
  const code=host.manifest.buildSpecularTransportWGSL(host.ray,CURRENT_SPECULAR_PARAMS).files['specular-solar-lighting.wgsl'];
  const input={code,bindGroups:[{entries:[{binding:18,visibility:4,buffer:{type:'read-only-storage'}}]}]};
  const times=[25217.2625,24777.4744,35903.399600000004],ids=[29288,8660,27812],layouts=[];
  for(const [i,arm] of ['before','layout','fixed'].entries()){
    const rows=evidence.get(arm+'-stdout.log').toString().trim().split(/\r?\n/).map(JSON.parse);
    assert.equal(rows.length,2);
    const [p,r]=rows,guard=evidence.json(arm+'-guard.json');
    const selected=buildFixedReliefStage(input,arm==='before'?'original':arm).code;
    assert.equal(p.event,'provenance');assert.equal(p.backend,'d3d12');
    assert.equal(p.mode,arm==='before'?'original':arm);
    assert.equal(p.selectedCodeSHA256,createHash('sha256').update(selected).digest('hex'));
    assert.equal(p.selectedCodeSHA256,report.arms[arm].selectedCodeSHA256);
    assert.equal(p.metadataSHA256,'0ff27850c043099773e3152d0e6c7433f95361bf97bd731b031f55d3e6a7135e');
    assert.equal(r.ok,true);assert.deepEqual(r.errors,[]);assert.deepEqual(r.diagnostics,[]);
    assert.equal(r.adapterInfo.isFallbackAdapter,false);assert.equal(r.timings.pipelineMs,times[i]);
    assert.equal(report.arms[arm].pipelineMs,times[i]);
    assert.equal(r.compileOnly,true);assert.equal(r.image,false);assert.equal(r.fps,null);
    assert.equal(guard.childId,ids[i]);assert.equal(guard.exitCode,0);assert.equal(guard.failure,null);
    assert.deepEqual(guard.cleanupErrors,[]);assert.equal(guard.clockPolicy,'unaltered');
    assert.equal(guard.jobBytes,6*1024**3);assert.equal(guard.wallSeconds,120);assert.equal(guard.outputBytes,256*1024**2);
    assert.equal(guard.binarySha256,'58e74bf02fc5bbacc41dcb8bef089961cd5bddd37830b87784e4fc624d145d1f');
    assert.equal(guard.captureSha256,'bedb82a5c29a9902aed0dd931e0006b9ff75cfb18a15ad23937730e2ca50d68b');
    assert.equal(guard.performanceAccepted,false);
    if(i)layouts.push(p.layoutSHA256);
  }
  assert.match(layouts[0],/^[0-9a-f]{64}$/);assert.equal(layouts[0],layouts[1]);
  assert.equal(report.layoutRatio,times[1]/times[0]);assert.equal(report.layoutRequiredRatio,1.1);
  assert.ok(report.layoutRatio<=report.layoutRequiredRatio);
  assert.equal(report.fixedRequiredRatio,.8);
  assert.equal(report.fixedOriginalRatio,times[2]/times[0]);assert.equal(report.fixedLayoutRatio,times[2]/times[1]);
  assert.ok(report.fixedOriginalRatio>.8);assert.ok(report.fixedLayoutRatio>.8);
  for(const k of ['compileAccepted','afterControlRun','nativeMatrixRun','ordinaryAccepted','qualityAccepted','performanceAccepted','logicalPacketAuthority'])assert.equal(report[k],false);
});
